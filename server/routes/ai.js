import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { requireAuth, userMgmtActive } from '../middleware/auth.js';
import { wrap } from '../logger.js';
import { getAiConfig } from '../ai.js';
import { makeRateLimiter } from '../middleware/rate-limit.js';
import { getOpenAIChatParams } from '../lib/openai-chat-params.js';
import { toolMessagesForOpenAI } from '../lib/tool-messages.js';
import { aiModelFor, aiRequiresApiKey, normalizeAiBaseUrl } from '../lib/ai-endpoint.js';
import { APP_VERSION } from './version-source.js';
import db from '../db.js';

const router = Router();
const aiChatLimit = makeRateLimiter({ max: 30, windowMs: 60_000, label: 'ai' });

const uid = req => userMgmtActive() ? req.user.id : null;
const MAX_HISTORY = 200; // rows kept per user

// ── GET /api/ai/history ───────────────────────────────────────────────────────
router.get('/history', requireAuth, wrap((req, res) => {
  const u = uid(req);
  // The newest 100, oldest first. id breaks ties: a question and its
  // answer are often saved in the same second.
  const rows = u == null
    ? db.prepare(`SELECT role, content, created_at FROM (SELECT id, role, content, created_at FROM ai_chat_history WHERE user_id IS NULL ORDER BY created_at DESC, id DESC LIMIT 100) ORDER BY created_at ASC, id ASC`).all()
    : db.prepare(`SELECT role, content, created_at FROM (SELECT id, role, content, created_at FROM ai_chat_history WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100) ORDER BY created_at ASC, id ASC`).all(u);
  res.json(rows);
}));

// ── POST /api/ai/history ──────────────────────────────────────────────────────
// Dedup guard: if the most recent row for this user is identical (same role
// and content) and was written within the last 3s, skip the insert. Prevents
// duplicate rows from network retries, the tool-use loop emitting twice, or
// two devices racing to record the same message — which previously poisoned
// the chat list with rows the Svelte 5 each-key collision check would throw
// on (#40). 3s is loose enough to absorb client retries; tighter than the
// human typing cadence so two genuine consecutive messages still go through.
router.post('/history', requireAuth, wrap((req, res) => {
  const { role, content } = req.body;
  if (!role || !content) return res.status(400).json({ error: 'role and content required' });
  const u = uid(req);

  const recentSql = u == null
    ? `SELECT role, content FROM ai_chat_history WHERE user_id IS NULL AND created_at >= datetime('now', '-3 seconds') ORDER BY created_at DESC LIMIT 1`
    : `SELECT role, content FROM ai_chat_history WHERE user_id = ? AND created_at >= datetime('now', '-3 seconds') ORDER BY created_at DESC LIMIT 1`;
  const recent = u == null ? db.prepare(recentSql).get() : db.prepare(recentSql).get(u);
  if (recent && recent.role === role && recent.content === content) {
    return res.json({ ok: true, deduped: true });
  }

  if (u == null) {
    db.prepare(`INSERT INTO ai_chat_history (user_id, role, content) VALUES (NULL, ?, ?)`).run(role, content);
    // Trim oldest beyond MAX_HISTORY
    db.prepare(`DELETE FROM ai_chat_history WHERE user_id IS NULL AND id NOT IN (SELECT id FROM ai_chat_history WHERE user_id IS NULL ORDER BY created_at DESC LIMIT ?)`).run(MAX_HISTORY);
  } else {
    db.prepare(`INSERT INTO ai_chat_history (user_id, role, content) VALUES (?, ?, ?)`).run(u, role, content);
    db.prepare(`DELETE FROM ai_chat_history WHERE user_id = ? AND id NOT IN (SELECT id FROM ai_chat_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)`).run(u, u, MAX_HISTORY);
  }
  res.json({ ok: true });
}));

// ── DELETE /api/ai/history ────────────────────────────────────────────────────
router.delete('/history', requireAuth, wrap((req, res) => {
  const u = uid(req);
  if (u == null) {
    db.prepare(`DELETE FROM ai_chat_history WHERE user_id IS NULL`).run();
  } else {
    db.prepare(`DELETE FROM ai_chat_history WHERE user_id = ?`).run(u);
  }
  res.json({ ok: true });
}));

/**
 * POST /api/ai/chat
 * Server-side proxy for AI calls — used when AI config is env-locked.
 * The API key never leaves the server; clients send only messages + systemPrompt.
 */
// Payload caps to bound a misbehaving client (or compromised account) from
// burning through the admin's AI API budget with one giant request.
// 8 MB cap leaves comfortable headroom for a downscaled meal photo
// (~150-300 KB base64) plus several rounds of tool-use chat history; still
// orders of magnitude under what would let a single user DoS the proxy.
const AI_MAX_MESSAGES   = 60;
const AI_MAX_BYTES      = 8_000_000;

// Normalise any image content part on an incoming message to the OpenAI
// wire shape `{type:'image_url', image_url:{url:'data:...'}}`. The proxy
// used to forward user content verbatim, so an oai-compat endpoint (e.g.
// LiteLLM in front of Bedrock) that only speaks the OpenAI schema would
// reject Anthropic-shaped image parts with `invalid content type=image`.
// Idempotent: already-correct `image_url` parts pass through unchanged;
// non-array/string content is returned as-is. Fixes #114.
function _normaliseImagePartsToOpenAI(msg) {
  if (!msg || !Array.isArray(msg.content)) return msg;
  const normalised = msg.content.map(part => {
    if (!part || typeof part !== 'object') return part;
    // Anthropic-native shape from older/mis-branched clients.
    if (part.type === 'image' && part.source?.type === 'base64' && part.source.media_type && part.source.data) {
      return {
        type: 'image_url',
        image_url: { url: `data:${part.source.media_type};base64,${part.source.data}` },
      };
    }
    // LiftTrace internal shape leaking through callAIProxy.
    if (part.type === 'image' && typeof part.dataUrl === 'string') {
      return { type: 'image_url', image_url: { url: part.dataUrl } };
    }
    return part;
  });
  return { ...msg, content: normalised };
}

/**
 * POST /api/ai/chat
 *
 * Server-side proxy used when AI config is env-locked. The API key never
 * leaves the server; clients send an OpenAI-shaped
 * request and get an OpenAI-shaped response back.
 *
 * Wire shape (request):
 *   {
 *     messages:     [...openai-style messages...],
 *     systemPrompt: string,
 *     tools?:       [{name, description, parameters}]  // NT tool schema
 *   }
 *
 * Wire shape (response):
 *   { text: string }                                // final reply, no tools
 *   { assistantMessage, toolCalls: [{id,name,args}] } // tools fired
 *
 * The client's callAIProxy runs the multi-round tool loop: when toolCalls
 * are returned, it executes them locally (tools touch the client's DB +
 * UI), appends `{role:'tool', tool_call_id, content}` messages, and
 * re-invokes the proxy. Tool execution intentionally stays client-side —
 * tools like get_diary / propose_quick_calories need access to local
 * state the server doesn't have.
 *
 * All env-locked calls go to one OpenAI-compatible Chat Completions endpoint
 * (the official OpenAI API by default).
 */
router.post('/chat', requireAuth, aiChatLimit, wrap(async (req, res) => {
  const { messages: rawMessages, systemPrompt, tools } = req.body;
  if (!Array.isArray(rawMessages)) return res.status(400).json({ error: 'messages array required' });
  // Normalise every user-message image part to OpenAI wire shape
  // (`{type:'image_url', image_url:{url:'data:...'}}`) before forwarding.
  // This keeps older cached clients (and their Anthropic-shaped image parts)
  // working against the single OpenAI-compatible endpoint. Fixes #114.
  const messages = rawMessages.map(_normaliseImagePartsToOpenAI);
  if (messages.length > AI_MAX_MESSAGES) {
    return res.status(413).json({ error: `Too many messages (max ${AI_MAX_MESSAGES})` });
  }
  const payloadBytes = JSON.stringify(messages).length
                     + (typeof systemPrompt === 'string' ? systemPrompt.length : 0)
                     + (Array.isArray(tools) ? JSON.stringify(tools).length : 0);
  if (payloadBytes > AI_MAX_BYTES) {
    return res.status(413).json({ error: `Payload too large (${payloadBytes} bytes; max ${AI_MAX_BYTES})` });
  }

  const cfg = getAiConfig();
  const baseUrl  = normalizeAiBaseUrl(cfg.ai_base_url);
  const model    = aiModelFor(baseUrl, cfg.ai_model);
  const apiKey   = cfg.ai_api_key;
  const toolsArr = Array.isArray(tools) ? tools : [];

  // The public OpenAI endpoint needs a key. Custom OpenAI-compatible
  // endpoints (Ollama, LM Studio, etc.) may not.
  if (!apiKey && aiRequiresApiKey(baseUrl)) {
    return res.status(503).json({ error: 'AI not configured on server. Set AI_API_KEY in environment.' });
  }
  if (!model) {
    return res.status(503).json({ error: 'AI not configured on server. Set AI_MODEL for this AI_BASE_URL.' });
  }

  const result = await _callOpenAI(apiKey || '', model, messages, systemPrompt, toolsArr, baseUrl);
  res.json(result);
}));

export default router;

// ── OpenAI-compatible implementation (server-side) ────────────────────────────
//
// Takes OpenAI-shape inputs and returns one of:
//   { text: string }                                — final assistant reply
//   { assistantMessage, toolCalls: [{id,name,args}] } — model wants tools
//
// assistantMessage is OpenAI-shape (role:'assistant', content, tool_calls)
// so the client can append it verbatim to its message history before
// dispatching tool results back through the proxy.

// OpenCode's Go API rejects chat requests without x-opencode-session
// (400 MissingSessionID). One stable id per server process covers the
// shared AI proxy; OpenCode also asks clients to identify themselves.
const OPENCODE_SESSION_ID = randomUUID();
function _isOpenCodeBase(baseUrl) {
  try {
    const host = new URL(baseUrl).hostname;
    return host === 'opencode.ai' || host.endsWith('.opencode.ai');
  } catch {
    return false;
  }
}

async function _callOpenAI(apiKey, model, messages, systemPrompt, tools, baseUrl = 'https://api.openai.com') {
  const openaiTools = (tools || []).map(t => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

  const body = {
    model,
    messages: [{ role: 'system', content: systemPrompt }, ...toolMessagesForOpenAI(messages)],
    ...getOpenAIChatParams({
      baseUrl,
      model,
      hasTools: openaiTools.length > 0,
    }),
  };
  if (openaiTools.length) body.tools = openaiTools;

  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    ...(apiKey ? { 'Authorization': `Bearer ${apiKey}` } : {}),
    ...(_isOpenCodeBase(baseUrl) ? {
      'User-Agent': `NutriTrace/${APP_VERSION}`,
      'x-opencode-session': OPENCODE_SESSION_ID,
    } : {}),
  };

  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || `OpenAI API error ${res.status}`);

  const msg = data.choices?.[0]?.message || {};
  if (!msg.tool_calls || msg.tool_calls.length === 0) {
    return { text: msg.content || '' };
  }
  const toolCalls = msg.tool_calls.map(tc => ({
    id:   tc.id,
    name: tc.function?.name,
    args: _safeJsonParse(tc.function?.arguments, {}),
  }));
  return { assistantMessage: msg, toolCalls };
}

function _safeJsonParse(s, fallback) {
  if (typeof s !== 'string') return fallback;
  try { return JSON.parse(s); } catch { return fallback; }
}
