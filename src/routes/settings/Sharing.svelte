<script>
  import { _ } from 'svelte-i18n';
  import { userMgmtActive } from '../../stores/auth.js';
  import { isNative, getServerUrl } from '../../lib/platform.js';

  $: isNativeLocal = isNative && !getServerUrl();
</script>

{#if $userMgmtActive && !isNativeLocal}
  <div class="section-body">
    <p class="settings-group-heading">{$_('ui_settings_general.sharing.shared_library_title')}</p>
    <p class="settings-group-sub">{$_('ui_settings_general.sharing.shared_library_desc')}</p>
    <div class="card settings-card">
      <div class="setting-row">
        <div>
          <span class="setting-label">{$_('ui_settings_general.sharing.shared_library_label')}</span>
          <span class="setting-desc">{$_('ui_settings_general.sharing.shared_library_card_desc')}</span>
        </div>
      </div>
    </div>
  </div>
{/if}
