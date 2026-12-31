<script>
  import { slide } from 'svelte/transition';
  import { _ } from 'svelte-i18n';
  import Toggle from './Toggle.svelte';
  import ConnectionStatus from './ConnectionStatus.svelte';
  import { showSuccess, showError } from '../../stores/toast.js';
  import {
    aiEnabled, aiApiKey, aiModel, aiBaseUrl, aiKeyVerified,
  } from '../../stores/settings.js';
  import { callAI, callAIProxy } from '../../lib/aiChat.js';
  import { AI_DEFAULT_MODEL, aiRequiresApiKey } from '../../lib/ai-endpoint.js';
  import { DB } from '../../lib/db.js';
  import { scheduleSave } from '../../stores/settings.js';

  export let envLocks = { ai: false, ai_enabled: false };

  function set(key, value) { DB.setSetting(key, value); scheduleSave(key, value); }

  // ── AI connection state ────────────────────────────────────────────────────
  let aiEnabledVal = DB.getSetting('aiEnabled', false);
  let aiApiKeyVal  = DB.getSetting('aiApiKey', '');
  let aiModelVal   = DB.getSetting('aiModel', '');
  let aiBaseUrlVal = DB.getSetting('aiBaseUrl', '');
  let testing      = false;
  let testError    = '';

  // When env-locked, the displayed state comes from the env-set value
  // (server's AI_ENABLED env var resolved on startup), not the per-user
  // setting. Without this, setting AI_ENABLED=true in compose left the
  // toggle stuck OFF because aiEnabled in user_settings was never flipped.
  // Issue #36.
  $: _displayedAiEnabled = envLocks.ai ? !!envLocks.ai_enabled : aiEnabledVal;
  $: _needsApiKey = aiRequiresApiKey(aiBaseUrlVal);
  $: _hasAll = envLocks.ai
    ? !!envLocks.ai_enabled
    : (aiEnabledVal
        && !!aiModelVal?.trim()
        && (!_needsApiKey || !!aiApiKeyVal?.trim()));
  $: testStatus = testing
    ? 'testing'
    : testError
      ? 'fail'
      : ($aiKeyVerified || _hasAll ? 'ok' : '');

  // Reactive saves
  $: { aiEnabled.set(aiEnabledVal); }
  $: { set('aiModel', aiModelVal); _invalidate(); }

  function _invalidate() {
    if ($aiKeyVerified) aiKeyVerified.set(false);
    testError = '';
  }

  // Auto-save-on-blur for the API key + Base URL. The test only fires when
  // the value actually changed since the last save.
  let _lastSavedApiKey = aiApiKeyVal;
  let _lastSavedBaseUrl = aiBaseUrlVal;
  async function saveAiKey() {
    if (aiApiKeyVal === _lastSavedApiKey) return;
    _lastSavedApiKey = aiApiKeyVal;
    set('aiApiKey', aiApiKeyVal);
    await testConnection();
  }

  async function saveAiBaseUrl() {
    const trimmed = aiBaseUrlVal.trim();
    if (trimmed === _lastSavedBaseUrl) return;
    _lastSavedBaseUrl = trimmed;
    set('aiBaseUrl', trimmed);
    await testConnection();
  }

  $: canTest = envLocks.ai
    || (!!aiModelVal?.trim() && (!_needsApiKey || !!aiApiKeyVal?.trim()));

  async function testConnection() {
    if (!canTest && !envLocks.ai) {
      testError = $_('ui_settings_general.trace.fill_required');
      return;
    }
    testing   = true;
    testError = '';
    try {
      const messages     = [{ role: 'user', content: 'Say "hi" in one word.' }];
      const systemPrompt = 'You are a test bot. Reply with exactly one short word.';
      let text;
      if (envLocks.ai) {
        text = await callAIProxy({ messages, systemPrompt });
      } else {
        text = await callAI({
          apiKey:   aiApiKeyVal,
          model:    aiModelVal,
          baseUrl:  aiBaseUrlVal,
          messages,
          systemPrompt,
        });
      }
      if (!text || typeof text !== 'string') throw new Error($_('settings_trace.toast.empty_response'));
      aiKeyVerified.set(true);
      showSuccess($_('settings_trace.toast.connected'));
    } catch (e) {
      testError = e.message || $_('settings_trace.toast.test_failed');
      aiKeyVerified.set(false);
      showError(testError);
    } finally {
      testing = false;
    }
  }

  $: _providerLabel = envLocks.ai
    ? $_('settings_trace.provider_env_locked')
    : $_('ui_js.ai_chat.providers.oai_compat');
</script>

<div class="section-body" transition:slide={{ duration: 180 }}>
  {#if envLocks.ai}
    <div class="env-lock-banner">
      <span class="material-symbols-rounded">lock</span>
      {$_('settings_trace.env_lock_banner')}
    </div>
  {/if}
  <div class="card settings-card">
    {#if _displayedAiEnabled}
      <ConnectionStatus
        status={testStatus}
        connectedAs={_providerLabel}
        error={testError}
        onRetest={() => testConnection()}
        retestDisabled={testing}
      />
    {/if}
    <div class="setting-row">
      <div>
        <span class="setting-label">{$_('settings_trace.labels.enable')}</span>
        <div class="setting-desc">{$_('settings_trace.labels.enable_desc')}</div>
      </div>
      <Toggle checked={_displayedAiEnabled} on:change={e => aiEnabledVal = e.detail} disabled={envLocks.ai} />
    </div>

    {#if _displayedAiEnabled}
      <div class="setting-divider"></div>
      <div class="form-group" style="padding:10px 16px">
        <label class="form-label" for="ai-base-url">{$_('settings_trace.labels.base_url')}</label>
        <input id="ai-base-url" class="input" type="url"
          placeholder={$_('settings_trace.labels.base_url_ph')}
          bind:value={aiBaseUrlVal}
          on:blur={saveAiBaseUrl}
          autocomplete="off" style="width:100%" disabled={envLocks.ai} />
        <div class="setting-desc" style="margin-top:6px">
          {$_('settings_trace.labels.base_url_desc')}
        </div>
      </div>
      <div class="setting-divider"></div>
      <div class="setting-row">
        <label class="setting-label" for="ai-model">{$_('settings_trace.labels.model')}</label>
        <input id="ai-model" class="input" style="width:220px;text-align:right"
          placeholder={AI_DEFAULT_MODEL}
          bind:value={aiModelVal} disabled={envLocks.ai} />
      </div>

      {#if !envLocks.ai}
        <div class="setting-divider"></div>
        <div class="form-group" style="padding:10px 16px">
          <label class="form-label" for="ai-api-key">
            {$_('settings_trace.labels.api_key')}{!_needsApiKey ? $_('settings_trace.labels.api_key_optional_suffix') : ''}
          </label>
          <input id="ai-api-key" class="input" type="password"
            placeholder={_needsApiKey ? $_('settings_trace.labels.api_key_ph_cloud') : $_('settings_trace.labels.api_key_ph_local')}
            bind:value={aiApiKeyVal}
            on:blur={saveAiKey}
            autocomplete="new-password" style="width:100%" />
          <div class="setting-desc" style="margin-top:6px">
            {#if _needsApiKey}
              {$_('settings_trace.labels.key_hint_openai')} <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener" class="about-link">platform.openai.com</a>
            {:else}
              {$_('settings_trace.labels.key_hint_oai_compat')}
            {/if}
          </div>
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  /* Mirror Settings.svelte scoped styles so cards look identical */
  .section-body { padding: 12px var(--page-px); display: flex; flex-direction: column; gap: 10px; }
  .settings-card {
    background: var(--surface-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .setting-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 13px 16px;
    min-height: 50px;
  }
  .setting-label { font-size: 14px; font-weight: 500; flex: 1; }
  .setting-divider { height: 1px; background: var(--border); margin: 0 16px; }

  .form-group { display: flex; flex-direction: column; gap: 6px; }
  .form-label { font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-3); }

  .env-lock-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    font-size: 13px;
    color: var(--text-3);
  }

  .about-link { color: var(--accent); text-decoration: underline; }
</style>
