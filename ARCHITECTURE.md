# Architecture

Orientation for new contributors. Covers the shape of the codebase,
the design decisions worth knowing before touching things, and the
house conventions that aren't obvious from reading the source.

> **Fork scope:** mobile web/PWA only. The native Android shell (`android/`),
> its build tooling, and Android-specific build/test hooks were removed.
> Android and iPhone use the same web client. Some Capacitor-guarded modules
> remain in the web source as legacy code paths; they are not a supported
> native runtime. This document describes the supported web architecture.

## Stack

- **Frontend:** Svelte 5 in compatibility mode (`runes: false`, so components
  keep Svelte 4 syntax), svelte-spa-router v4 (hash routing), Vite 6
- **Server:** Node + Express, better-sqlite3
- **Mobile:** PWA (mobile web; the same client on Android and iPhone)
- **Deploy:** `docker compose up -d`, serves on port 3001

## Layout

The important reads:

- `src/App.svelte`, root, `{#key $location}` destroys/recreates routes on nav
- `src/lib/api.js` (via `src/lib/apiFetch.js` interceptor), routes API calls over HTTP with the browser offline fallback
- `src/lib/db.js`, IndexedDB abstraction for the PWA
- `src/lib/aiChat.js`, multi-provider AI (Claude/OpenAI/Gemini) with tool-use loop
- `src/stores/diary.js`, `currentDate`, `currentEntry`, `diaryTotals`, mutations
- `src/stores/settings.js`, all settings as `createSettingStore` instances
- `src/routes/Diary.svelte`, main diary
- `src/routes/Foods.svelte`, food picker with source filters (Local / OFF / USDA / Mealie / From Others)
- `src/routes/Statistics.svelte`, charts page
- `src/routes/Wellness.svelte`, all wellness UI (metrics, sparklines, insights)
- `src/routes/Settings.svelte`, thin orchestrator, sections split into `src/components/settings/*.svelte`
- `server/routes/`, Express handlers, one file per entity

Everything else is discoverable with `grep` and `ls`.

## Key Design Decisions

Things you'd want to know before rewriting them.

### Routing re-mounts on nav

`{#key $location}` in App.svelte forces route components to
destroy/recreate on every nav so `onMount` fires fresh each time.
Intentional. Reordering or removing this breaks skeleton loaders and
the diary's `loadEntry(today)` on-mount pattern.

### `addDiaryItem` reads from DB, not `currentEntry`

Never relies on the in-memory `currentEntry` being current. Always
reads the latest state from the DB, mutates, writes back. Prevents
race conditions when the user is fast-switching dates.

### Settings auto-save with anti-feedback guards

Most settings save reactively via `$: set(key, value)`. Meal names
save on blur. The `_suppressSync` flag in the settings store prevents
a feedback loop when loading server settings back into Svelte stores.
A 10-second recently-changed protection window prevents server pull
from overwriting local changes. Settings write to SQLite immediately
(not debounced) on `.set()`. PWA polls server every 30s and on
`visibilitychange` for real-time sync.

### Wellness scores are client-calculated

Fitbit doesn't expose sleep score via its API, so it's estimated
server-side. Readiness and stress are calculated client-side from
30-day HRV and RHR baselines. Rebuild logic lives with the sparkline
components so the calculation is next to the display.

### Fitbit OAuth scopes

`activity heartrate sleep oxygen_saturation respiratory_rate cardio_fitness temperature profile location`.
`location` is required for TCX / GPS route data on workout logs.
Do not drop scopes when refactoring, users would silently lose
workout maps.

### AI Assistant tool use

The assistant (default name "Trace") uses function calling across all
providers (Claude, OpenAI, Gemini). Seven tools: `get_wellness_data`,
`get_body_composition`, `get_diary` (items + day notes + per-item
notes + brand), `get_workouts`, `get_goals`, `get_diary_averages`,
`get_meals` (saved Meals/Recipes library, cap 50). Execution loop
runs up to 5 rounds. System prompt instructs the AI to always use
tools to fetch real data rather than relying on context. See
`src/lib/aiChat.js`.

### Notifications: two delivery channels

Device notifications (`src/lib/notifications.js`) use the Web
Notification API on the PWA. Push
service channel (Apprise / Gotify / ntfy, one at a time). Device
reminders use `every: 'day'` for infinite repeat and re-schedule on
app open. Server scheduler (`server/lib/scheduler.js`) runs every 15
min, handles push reminders for PWA users, scheduled wellness sync,
and weekly summaries. Push delivery via `server/lib/push-notify.js`.
Goal celebrations cover every goal type (calories, protein, carbs,
fat, water, steps, sleep). Each goal fires at most once per day via
a `_celebratedToday` Set.

### Fuzzy food search

Local food/meal/recipe search uses edit-distance matching (tolerance
1 for words of at least 4 chars) after exact substring and
word-by-word checks. Implemented in `Foods.svelte` via `_fuzzyMatch()`
and `_editDist()` helpers. External source search (OFF / USDA)
unchanged.

### Bundle code-splitting

`vite.config.js` `manualChunks` splits `chart.js` into `charts`,
`jszip` into `jszip`, and `emoji-picker-element` into `emoji` as
separate async chunks loaded on demand. Keeps initial bundle lean.

### Statistics goal-line label

Labeled "Base Goal" instead of "Goal" when the metric is `calories`
and `calorieGoalMode === 'dynamic'`, to clarify the fixed reference
vs. adaptive daily goal.

### Password requirements

8+ characters with uppercase, lowercase, number, and special
character. Validated server-side in `server/routes/auth.js` and
client-side in Wizard, Profile, and the invite-accept flow.

### Browser offline mode

`src/lib/offline-api.js` sits in front of every API call in the
browser. Online it calls the server and keeps what comes back in an
IndexedDB mirror; unreachable, it answers the diary, your foods,
meals, recipes, activity, settings, goals, fasts and profile from the
mirror and queues writes in an outbox. Back online, queued days and
food, meal, activity and fast edits go up through `/api/sync/push`, so
the server merges browser edits through the same sync endpoint. It deliberately avoids the Background Sync API
(Safari lacks it, and iPhone is why this exists); the page flushes on
a backoff and on the `online` event, and a Web Lock keeps two tabs
from sending at once. The merge rules are pure functions in
`src/lib/offline-edits.js` so they test without a browser.

### Fold framework

`src/lib/fold-core.js` is pure and tested: size classes and fold
reports turned into `{ posture, start, end }`. `src/lib/fold.js` reads
the fold from the browser's Viewport Segments API and sets `fold-book`, `fold-tabletop`
or `fold-flat` plus `--fold-start` / `--fold-end` on `<html>`.
`src/styles/fold.css` moves only surfaces that can't be scrolled out
of the way (dialogs, sheets, menus, Trace) off the crease; a diary,
chart or photo may cross it. Wide layouts gate on `html.wide-content`
(720px of content beside the sidebar), not on the viewport width.

## Svelte Reactivity Rules

- **Functions in templates:** Svelte only tracks dependencies that
  appear DIRECTLY in template expressions. Pass reactive values as
  explicit function parameters. Don't close over them.
- **`$:` reactive statements:** fire on mount AND on change. Don't
  add redundant `onMount` calls.
- **Async race guards:** capture the key before await, check it still
  matches after.

## Environment Variables

See `.env.example` for the full list. Key ones:

- `JWT_SECRET`, required for production (warns at startup if not set)
- `RECOVERY_TOKEN`, required for lockout recovery
- `LOG_LEVEL`, error / warn / info (default) / debug / trace
- `TRACE_REQUEST_BODIES`, separately opts sensitive request content into trace logs
- `TRACE_REQUEST_PATHS` and `TRACE_BODY_MAX_BYTES`, limit traced routes and output size (`none` disables body tracing)
- Request diagnostics count bytes before parsing and capture selected, bounded request bodies after access checks; `X-Request-ID` correlates client and server logs
- `SMTP_*`, optional, locks Settings UI fields when set
- `AI_*`, optional, locks AI Assistant settings when set
- `PUBLIC_URL`, the address emailed links (reset, invite, sharing)
  use; unset, an address an admin has used, never request headers
- `ALLOW_PRIVATE_IMAGE_URLS`, lets every account, not only an admin,
  download photo links from the server's own network
- `UPDATE_CHECK=off`, turns the server's GitHub release checks off
  whatever the in-app setting says

## Conventions

- **Cookie / storage prefix:** `wl_u<id>_<key>` (legacy from
  waistline; intentional)
- **Auth cookie:** `nutritrace_token`
- **Comments:** state the non-obvious constraint or say nothing.
  Skip comments that restate the next line

## Build & Release

```bash
npm run dev                    # local dev server
npm run build                  # PWA build to dist/
```

There are no native Android/iOS build targets in this fork.

## Related Docs

- [`ROADMAP.md`](ROADMAP.md), what's planned, what's released
- [`CHANGELOG.md`](CHANGELOG.md), per-release notes
- [`CONTRIBUTING.md`](CONTRIBUTING.md), how to open a PR
- [`DEPLOY.md`](DEPLOY.md), full deployment guide
