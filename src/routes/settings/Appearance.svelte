<script>
  import { onDestroy } from 'svelte';
  import { _ } from 'svelte-i18n';
  import Toggle from '../../components/settings/Toggle.svelte';
  import { DB } from '../../lib/db.js';
  import { COLOR_SCHEMES } from '../../lib/color-schemes.js';
  import {
    appearance, colorScheme, sidebarPersistent, goalCelebrations, forceMobileLayout,
    applyAppearance, applyColorScheme, scheduleSave,
  } from '../../stores/settings.js';

  function set(key, value) { DB.setSetting(key, value); scheduleSave(key, value); }

  $: SCHEME_OPTS = COLOR_SCHEMES.map(s => ({
    ...s,
    name: $_(s.nameKey),
    desc: $_(s.descKey),
  }));
  $: APPEARANCE_OPTS = [
    { value: 'system', label: $_('ui_settings_general.appearance.theme_options.system') },
    { value: 'dark',   label: $_('ui_settings_general.appearance.theme_options.dark')   },
    { value: 'light',  label: $_('ui_settings_general.appearance.theme_options.light')  },
  ];
  $: NAV_STYLE_OPTS = [
    { value: 'bottom',   label: $_('ui_settings_general.appearance.nav_style.bottom')  },
    { value: 'sidebar',  label: $_('ui_settings_general.appearance.nav_style.sidebar') },
    { value: 'both',     label: $_('ui_settings_general.appearance.nav_style.both')    },
  ];
  $: START_PAGE_OPTS = [
    { value: '/',           label: $_('nav.diary')      },
    { value: '/foods',      label: $_('nav.foods')      },
    { value: '/statistics', label: $_('nav.statistics') },
    { value: '/wellness',   label: $_('nav.wellness')   },
    { value: '/goals',      label: $_('nav.goals')      },
    { value: '/settings',   label: $_('nav.settings')   },
  ];

  let navStyle  = DB.getSetting('navStyle',  'both');
  let startPage = DB.getSetting('startPage', '/');
  let disableAnimations        = DB.getSetting('disableAnimations', false);
  let sidebarPersistentVal     = DB.getSetting('sidebarPersistent', false);

  // Track viewport width reactively so the persistent-sidebar toggle hides on
  // phones (and reappears if the user rotates a tablet to landscape, etc.).
  // Threshold matches App.svelte's _persistentAllowed (768px = standard tablet).
  let _viewportW = typeof window !== 'undefined' ? window.innerWidth : 1024;
  function _onResize() { _viewportW = window.innerWidth; }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', _onResize);
  }
  onDestroy(() => {
    if (typeof window !== 'undefined') window.removeEventListener('resize', _onResize);
  });
  $: _persistentAllowed = _viewportW >= 768;

  $: set('navStyle', navStyle);
  $: set('startPage', startPage);
  $: set('disableAnimations', disableAnimations);
  $: { sidebarPersistent.set(sidebarPersistentVal); }
</script>

<div class="section-body">

  <!-- Group: Theme & Color -->
  <p class="settings-group-heading">{$_('ui_settings_general.appearance.group_theme_color')}</p>
  <p class="settings-group-sub">{$_('ui_settings_general.appearance.group_theme_color_desc')}</p>
  <div class="card settings-card">
    <div class="setting-row">
      <span class="setting-label">{$_('settings.appearance.theme')}</span>
      <div class="select-wrap" style="width:150px">
        <select class="select sel-sm" value={$appearance} on:change={e => applyAppearance(e.target.value)}>
          {#each APPEARANCE_OPTS as o}<option value={o.value}>{o.label}</option>{/each}
        </select>
      </div>
    </div>
    <div class="setting-divider"></div>
    <div class="setting-row" style="align-items:flex-start;flex-direction:column;gap:10px">
      <span class="setting-label">{$_('ui_settings_general.appearance.color_scheme')}</span>
      <div class="setting-desc">{$_('ui_settings_general.appearance.color_scheme_desc')}</div>
      <div class="scheme-grid">
        {#each SCHEME_OPTS as s}
          <button class="scheme-card" class:active={$colorScheme === s.id}
            aria-pressed={$colorScheme === s.id}
            on:click={() => applyColorScheme(s.id)}>
            <span class="scheme-preview" style="background:{s.previewBg};border-color:var(--card-border)">
              <span class="scheme-preview-card" style="background:{s.previewCard};color:{s.previewText}">
                {#each s.swatches as sw}<i style="background:{sw}"></i>{/each}
              </span>
            </span>
            <span class="scheme-name">
              {s.name}
              {#if $colorScheme === s.id}
                <span class="material-symbols-rounded scheme-check" aria-hidden="true">check_circle</span>
              {/if}
            </span>
            <span class="scheme-desc">{s.desc}</span>
          </button>
        {/each}
      </div>
    </div>
  </div>

  <!-- Group: Navigation -->
  <p class="settings-group-heading">{$_('ui_settings_general.appearance.group_navigation')}</p>
  <p class="settings-group-sub">{$_('ui_settings_general.appearance.group_navigation_desc')}</p>
  <div class="card settings-card">
    <div class="setting-row">
      <span class="setting-label">{$_('settings.appearance.navigation_style')}</span>
      <div class="select-wrap" style="width:150px">
        <select class="select sel-sm" bind:value={navStyle}>
          {#each NAV_STYLE_OPTS as o}<option value={o.value}>{o.label}</option>{/each}
        </select>
      </div>
    </div>
    {#if (navStyle === 'sidebar' || navStyle === 'both') && _persistentAllowed}
      <div class="setting-divider"></div>
      <div class="setting-row">
        <div>
          <span class="setting-label">{$_('settings_main.persistent_sidebar')}</span>
          <div class="setting-desc">{$_('settings_main.persistent_sidebar_desc')}</div>
        </div>
        <Toggle checked={sidebarPersistentVal} on:change={e => sidebarPersistentVal = e.detail} />
      </div>
    {/if}
    <div class="setting-divider"></div>
    <div class="setting-row">
      <span class="setting-label">{$_('settings_main.start_page')}</span>
      <div class="select-wrap" style="width:150px">
        <select class="select sel-sm" bind:value={startPage}>
          {#each START_PAGE_OPTS as o}<option value={o.value}>{o.label}</option>{/each}
        </select>
      </div>
    </div>
    <div class="setting-divider"></div>
    <div class="setting-row">
      <div>
        <span class="setting-label">{$_('ui_settings_general.appearance.force_mobile')}</span>
        <div class="setting-desc">{$_('ui_settings_general.appearance.force_mobile_desc')}</div>
      </div>
      <Toggle checked={$forceMobileLayout} on:change={e => forceMobileLayout.set(e.detail)} />
    </div>
  </div>

  <!-- Group: Motion & Chrome -->
  <p class="settings-group-heading">{$_('ui_settings_general.appearance.group_motion')}</p>
  <p class="settings-group-sub">{$_('ui_settings_general.appearance.group_motion_desc')}</p>
  <div class="card settings-card">
    <div class="setting-row">
      <span class="setting-label">{$_('settings_main.reduce_motion')}</span>
      <Toggle checked={disableAnimations} on:change={e => { disableAnimations = e.detail; set('disableAnimations', e.detail); }} />
    </div>
    <div class="setting-divider"></div>
    <div class="setting-row">
      <div>
        <span class="setting-label">{$_('settings_main.goal_pulse')}</span>
        <div class="setting-desc">{$_('settings_main.goal_pulse_desc')}</div>
      </div>
      <Toggle checked={$goalCelebrations} on:change={e => goalCelebrations.set(e.detail)} />
    </div>
  </div>

</div>

<style>
  .scheme-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 12px;
    width: 100%;
  }
  .scheme-card {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    padding: 12px;
    text-align: left;
    background: var(--surface-1);
    color: var(--text-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    cursor: pointer;
    transition: border-color var(--dur-fast), background var(--dur-fast);
  }
  .scheme-card:hover { background: var(--surface-2); }
  .scheme-card.active {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 6%, var(--surface-1));
  }
  .scheme-preview {
    height: 72px;
    padding: 12px;
    border: 1px solid var(--card-border);
    border-radius: var(--radius-md);
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
  }
  .scheme-preview-card {
    display: flex;
    gap: 6px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid rgba(44, 53, 49, 0.08);
    box-shadow: 0 1px 2px rgba(44, 53, 49, 0.04);
  }
  .scheme-preview-card i {
    width: 14px;
    height: 14px;
    border-radius: 4px;
    display: block;
  }
  .scheme-name {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 15px;
    font-weight: 700;
  }
  .scheme-check { margin-left: auto; font-size: 18px; color: var(--accent); }
  .scheme-desc {
    font-size: 12px;
    line-height: 1.45;
    color: var(--text-2);
  }
</style>
