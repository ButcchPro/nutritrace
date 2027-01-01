/**
 * Mobile Trace composer keyboard policy.
 *
 * On phones/tablets Return inserts a newline; the explicit paper-plane button
 * sends. On desktop web the original behavior stays: Enter sends and
 * Shift+Enter inserts a newline.
 */
export function isMobileChatDevice({ userAgent, coarseSmall, native } = {}) {
  if (native) return true;
  const ua = userAgent != null
    ? String(userAgent)
    : (typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '');
  if (/Android|iPhone|iPad|iPod|Mobile|IEMobile|Opera Mini/i.test(ua)) return true;
  if (coarseSmall != null) return !!coarseSmall;
  try {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 768px) and (pointer: coarse)').matches;
  } catch {
    return false;
  }
}

export function shouldSendOnEnter(event, mobile) {
  if (!event || event.key !== 'Enter') return false;
  if (mobile) return false;
  return !event.shiftKey;
}
