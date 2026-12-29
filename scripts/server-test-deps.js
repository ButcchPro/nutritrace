import { createRequire } from 'node:module';

const requireServer = createRequire(new URL('../server/package.json', import.meta.url));

/**
 * Return a human-readable skip reason when a server-only package is not
 * available to the current Node process. Integration tests use this to
 * skip instead of failing on machines that only installed the web client
 * dependencies. CI and Docker install server dependencies and run them.
 */
export function missingServerDependency(...names) {
  for (const name of names) {
    try {
      requireServer(name);
    } catch {
      return `${name} is unavailable (run npm ci --prefix server under Node 20)`;
    }
  }
  return null;
}
