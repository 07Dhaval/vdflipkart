const secureReferenceError = () => new Error('Your browser cannot create a secure payment reference. Use an up-to-date browser with HTTPS or localhost.');

export function createCheckoutIdempotencyKey(cryptoSource = globalThis.crypto) {
  if (typeof cryptoSource?.randomUUID === 'function') {
    try { return cryptoSource.randomUUID(); } catch { /* Try the secure byte API below. */ }
  }
  if (typeof cryptoSource?.getRandomValues !== 'function') throw secureReferenceError();

  // getRandomValues is also available on local-network HTTP pages, where
  // randomUUID may be unavailable because the page is not a secure context.
  const bytes = new Uint8Array(16);
  try { cryptoSource.getRandomValues(bytes); } catch { throw secureReferenceError(); }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
