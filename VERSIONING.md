# Versioning

This fork keeps its own SemVer 2.0.0 line, independent of
[TraceApps/nutritrace](https://github.com/TraceApps/nutritrace). Version numbers
always refer to this fork, never to upstream.

The first fork version line is **2.0.0**. It starts above upstream's current
1.4.0 line because this fork contains deliberate breaking changes relative to
upstream (Android client removed, only OpenAI-compatible AI) and new features.

## Rules

- **MAJOR** — incompatible changes to the HTTP API, persisted data/settings,
  client contracts, or removed features/protocols.
- **MINOR** — new, backward-compatible features.
- **PATCH** — backward-compatible fixes, security work, localization and docs.
- Pre-release identifiers such as `-rc.1` are allowed when a candidate needs
  one; otherwise the package version is plain `X.Y.Z`. Do not add build
  metadata to the app version.

## Single source of truth

The version lives in the root `package.json`.

- `src/lib/version.js` reads the `__APP_VERSION__` value injected from
  `package.json` by `vite.config.js`; the PWA shows that.
- `server/routes/version-source.js` reads the root `package.json` at boot
  unless `TRACEAPPS_APP_VERSION` is explicitly provided.
- The root entries in `package-lock.json` must be bumped with `package.json`.
- `scripts/version-sync.test.js` checks that these values stay in agreement.

No component or server version file should be edited by hand at release time.

## Releases

1. Decide the next version and update the root `package.json` and
   `package-lock.json` together. Update `FORK_CHANGES.md` and the release notes.
2. Run the build and tests.
3. Commit the release and, when instructed, create an annotated tag `vX.Y.Z`
   and publish a GitHub Release. Tags are for releases, not for every commit or
   deployment.
4. A Fly machine version (the number shown by `flyctl status`) is only a
   deployment counter. It is not the app version and must not be copied into
   `package.json`.

The maintainer controls pushes, tags, releases and deployments; none of those
happen automatically.

## Upstream

Upstream tags are visible in this fork's git history because the fork shares
history with TraceApps/nutritrace. Fork tags use `vX.Y.Z` on fork release
commits. Do not assume an upstream release is newer than the fork just because
its tag sorts higher.

The current web/PWA client has no release-check or install UI. It only uses the
service worker bundle update banner. The legacy server API `/api/updates` is
kept for older clients and still points at TraceApps/nutritrace releases; do
not rely on it in fork clients.
