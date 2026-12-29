import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { makeRateLimiter } from '../middleware/rate-limit.js';
import { fetchChecked, readBody } from '../lib/ssrf-guard.js';
import { logger } from '../logger.js';
import { normalizeMetaCode, metadataFromUpcItemDb } from '../lib/barcode-metadata.js';

const router = Router();
router.use(requireAuth);

const metadataLimit = makeRateLimiter({ max: 6, windowMs: 60_000, label: 'barcode-meta' });
const UPCITEMDB_LOOKUP = 'https://api.upcitemdb.com/prod/trial/lookup';

/**
 * GET /api/barcode/metadata?code=... — free identity-only fallback.
 * Requests go to a fixed provider URL; the caller's barcode is numeric and
 * validated before it is added. No API key or user data is sent.
 */
router.get('/metadata', metadataLimit, async (req, res) => {
  const code = normalizeMetaCode(req.query.code);
  if (!code) return res.status(400).json({ error: 'Invalid barcode', code: 'invalid_barcode' });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetchChecked(
      `${UPCITEMDB_LOOKUP}?upc=${encodeURIComponent(code)}`,
      {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'NutriTrace/2.0 (barcode metadata)' },
      },
      { maxRedirects: 0 },
    );
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* noop */ }
      if (response.status === 429) {
        return res.status(429).json({ error: 'Metadata provider rate limit reached', code: 'provider_rate_limit' });
      }
      return res.status(502).json({ error: 'Metadata service unavailable', code: 'provider_error' });
    }
    let data;
    try {
      data = JSON.parse((await readBody(response, 256 * 1024)).toString('utf8'));
    } catch {
      return res.status(502).json({ error: 'Invalid metadata response', code: 'provider_error' });
    }
    const meta = metadataFromUpcItemDb(data);
    return res.json(meta ? { found: true, source: 'upcitemdb', ...meta } : { found: false, source: 'upcitemdb' });
  } catch (e) {
    logger.warn(`[barcode-meta] lookup failed: ${e.message}`);
    return res.status(502).json({ error: 'Metadata service unavailable', code: 'provider_error' });
  } finally {
    clearTimeout(timer);
  }
});

export default router;
