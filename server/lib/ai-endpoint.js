/**
 * Shared AI endpoint normalization for the OpenAI-compatible protocol.
 *
 * A missing Base URL means OpenAI's public endpoint. Only the official OpenAI
 * origin uses its model default/renames and requires an API key; any other
 * endpoint is treated as a self-hosted/custom OpenAI-compatible gateway.
 */
export const AI_DEFAULT_BASE_URL = 'https://api.openai.com';
export const AI_DEFAULT_MODEL = 'gpt-5.6-luna';

const OPENAI_MODEL_RENAMES = { 'gpt-5.6': 'gpt-5.6-sol' };

export function normalizeAiBaseUrl(baseUrl) {
  return String(baseUrl || '').trim().replace(/\/+$/, '') || AI_DEFAULT_BASE_URL;
}

export function isOpenAIBaseUrl(baseUrl) {
  return normalizeAiBaseUrl(baseUrl) === AI_DEFAULT_BASE_URL;
}

export function aiModelFor(baseUrl, model) {
  let m = String(model || '').trim();
  if (!isOpenAIBaseUrl(baseUrl)) return m;
  if (!m) return AI_DEFAULT_MODEL;
  return OPENAI_MODEL_RENAMES[m] || m;
}

export function aiRequiresApiKey(baseUrl) {
  return isOpenAIBaseUrl(baseUrl);
}
