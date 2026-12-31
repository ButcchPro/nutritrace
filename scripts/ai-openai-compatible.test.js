/**
 * One AI protocol: OpenAI-compatible Chat Completions.
 *
 * The endpoint helpers keep the browser and the server proxy in lockstep.
 * The wire test stubs fetch so it proves the request shape without a network
 * or a real API key.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  AI_DEFAULT_BASE_URL,
  AI_DEFAULT_MODEL,
  aiModelFor,
  aiRequiresApiKey,
  isOpenAIBaseUrl,
  normalizeAiBaseUrl,
} from '../src/lib/ai-endpoint.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('endpoint defaults and Base URL normalization', () => {
  assert.equal(AI_DEFAULT_BASE_URL, 'https://api.openai.com');
  assert.equal(normalizeAiBaseUrl(''), AI_DEFAULT_BASE_URL);
  assert.equal(normalizeAiBaseUrl('  '), AI_DEFAULT_BASE_URL);
  assert.equal(normalizeAiBaseUrl(' https://gateway.example/v1/ '), 'https://gateway.example/v1');
  assert.equal(isOpenAIBaseUrl(''), true);
  assert.equal(isOpenAIBaseUrl('https://api.openai.com/'), true);
  assert.equal(isOpenAIBaseUrl('https://gateway.example'), false);
  assert.equal(aiRequiresApiKey(''), true);
  assert.equal(aiRequiresApiKey('https://gateway.example'), false);
});

test('only official OpenAI gets its default model and legacy model alias', () => {
  assert.equal(aiModelFor('', ''), AI_DEFAULT_MODEL);
  assert.equal(aiModelFor('https://api.openai.com', 'gpt-5.6'), 'gpt-5.6-sol');
  assert.equal(aiModelFor('https://api.openai.com', 'gpt-4o-mini'), 'gpt-4o-mini');
  assert.equal(aiModelFor('https://gateway.example', 'my-model'), 'my-model');
  assert.equal(aiModelFor('https://gateway.example', ''), '');
});

test('the shared endpoint helpers are identical in client and server', () => {
  assert.equal(read('../src/lib/ai-endpoint.js'), read('../server/lib/ai-endpoint.js'));
});

test('AI code and settings contain only the OpenAI-compatible path', () => {
  for (const f of ['../src/lib/aiChat.js', '../server/routes/ai.js']) {
    const src = read(f);
    assert.doesNotMatch(src, /api\.anthropic\.com|generativelanguage\.googleapis\.com/, f);
    assert.doesNotMatch(src, /_callClaude|_callGemini|AI_PROVIDERS|AI_MODELS|geminiModelFor|GEMINI_RETIRED/, f);
  }
  const settings = read('../src/components/settings/SettingsTrace.svelte');
  assert.doesNotMatch(settings, /aiProviderVal|AI_PROVIDERS|AI_MODELS|AI_DEFAULT_MODELS/);
  assert.match(settings, /DB\.getSetting\('aiBaseUrl',\s*''\)/);
  assert.match(settings, /DB\.getSetting\('aiApiKey',\s*''\)/);
  assert.match(settings, /DB\.getSetting\('aiModel',\s*''\)/);
  assert.match(settings, /id="ai-base-url"/);
  assert.match(settings, /bind:value=\{aiModelVal\}/);
  assert.match(settings, /bind:value=\{aiApiKeyVal\}/);
  assert.doesNotMatch(settings, /aiProvider/);
  const wizard = read('../src/routes/Wizard.svelte');
  assert.doesNotMatch(wizard, /intAIProvider|<option value="(?:claude|openai|gemini)"/);
});

test('SettingsTrace reads saved AI settings without a provider key', () => {
  const settings = read('../src/components/settings/SettingsTrace.svelte');
  assert.match(settings, /let aiApiKeyVal\s*=\s*DB\.getSetting\('aiApiKey',\s*''\)/);
  assert.match(settings, /let aiModelVal\s*=\s*DB\.getSetting\('aiModel',\s*''\)/);
  assert.match(settings, /let aiBaseUrlVal\s*=\s*DB\.getSetting\('aiBaseUrl',\s*''\)/);
  assert.match(read('../src/stores/settings.js'), /'aiEnabled','aiProvider','aiApiKey','aiModel','aiBaseUrl'/);
});

test('AI settings show only endpoint, model and a masked API key', () => {
  const settings = read('../src/components/settings/SettingsTrace.svelte');
  assert.match(settings, /id="ai-base-url"/);
  assert.match(settings, /id="ai-model"/);
  assert.match(settings, /id="ai-api-key"/);
  assert.match(settings, /<input id="ai-api-key" class="input" type="password"/);
  assert.doesNotMatch(settings, /aiShowKey|aiAssistantName|quickLogEnabled|smartLogVoiceLang|aiGoalInsights|activityAutoEstimate|diaryShowActivity/);
  for (const key of [
    'assistant_name', 'smart_log', 'voice_lang', 'trigger_words',
    'activity_estimate', 'goal_insights', 'reliability_title', 'reliability_body',
    'hide', 'show', 'key_stored_server', 'key_stored_device',
  ]) {
    assert.doesNotMatch(settings, new RegExp(`labels\\.${key}`), key);
  }
});

test('callAI uses Chat Completions and only requires a key for public OpenAI', async () => {
  const oldFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }) };
  };
  try {
    const { callAI } = await import('../src/lib/aiChat.js');
    const base = { messages: [{ role: 'user', content: 'hi' }], systemPrompt: 'sys', tools: [] };

    assert.equal(await callAI({ ...base, apiKey: '', model: 'my-model', baseUrl: 'https://gateway.example/base/' }), 'ok');
    const custom = calls.at(-1);
    assert.equal(custom.url, 'https://gateway.example/base/v1/chat/completions');
    assert.equal('Authorization' in custom.opts.headers, false);
    assert.equal(JSON.parse(custom.opts.body).model, 'my-model');
    assert.equal(JSON.parse(custom.opts.body).stream, false);

    await assert.rejects(
      () => callAI({ ...base, apiKey: '', model: 'gpt-5.6-luna', baseUrl: '' }),
      /API key/,
    );

    assert.equal(await callAI({ ...base, apiKey: 'test-key', model: '', baseUrl: '' }), 'ok');
    const official = calls.at(-1);
    assert.equal(official.url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(official.opts.headers.Authorization, 'Bearer test-key');
    assert.equal(JSON.parse(official.opts.body).model, AI_DEFAULT_MODEL);

    await assert.rejects(
      () => callAI({ ...base, apiKey: '', model: '', baseUrl: 'https://gateway.example' }),
      /model/,
    );
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('the server proxy reads baseUrl/model/key unchanged and has no provider switch', () => {
  const src = read('../server/routes/ai.js');
  assert.match(src, /const baseUrl\s*=\s*normalizeAiBaseUrl\(cfg\.ai_base_url\)/);
  assert.match(src, /const model\s*=\s*aiModelFor\(baseUrl, cfg\.ai_model\)/);
  assert.match(src, /aiRequiresApiKey\(baseUrl\)/);
  assert.match(src, /_callOpenAI\(apiKey \|\| '', model, messages, systemPrompt, toolsArr, baseUrl\)/);
  assert.match(src, /toolMessagesForOpenAI\(messages\)/);
  assert.doesNotMatch(src, /switch \(provider\)|case 'openai'|case 'oai-compat'/);
});
