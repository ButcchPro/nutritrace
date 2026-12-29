import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const pkg = JSON.parse(read('../package.json'));
const lock = JSON.parse(read('../package-lock.json'));

test('root package and lock versions agree and use SemVer', () => {
  assert.match(
    pkg.version,
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/,
    'package.json version must be SemVer',
  );
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
});

test('client and server read their version from package.json', () => {
  const vite = read('../vite.config.js');
  assert.match(vite, /package\.json/);
  assert.match(vite, /__APP_VERSION__/);

  const client = read('../src/lib/version.js');
  assert.match(client, /__APP_VERSION__/);
  assert.doesNotMatch(client, /v\d+\.\d+\.\d+/, 'client version must not be hard-coded');

  const server = read('../server/routes/version-source.js');
  assert.match(server, /readFileSync\('\.\/package\.json'/);
});
