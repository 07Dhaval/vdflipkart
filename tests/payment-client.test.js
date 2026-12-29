import test from 'node:test';
import assert from 'node:assert/strict';
import { createCheckoutIdempotencyKey } from '../src/payment-utils.js';

test('checkout uses the native secure UUID API when available', () => {
  const expected = '41f5eada-8c83-4d12-af15-a3592ddc64ef';
  const cryptoSource = {
    randomUUID() { assert.equal(this, cryptoSource); return expected; },
    getRandomValues() { assert.fail('The native UUID API should be preferred.'); },
  };
  assert.equal(createCheckoutIdempotencyKey(cryptoSource), expected);
});

test('LAN checkout constructs a UUIDv4 from secure random bytes when randomUUID is unavailable', () => {
  let calls = 0;
  const cryptoSource = {
    getRandomValues(bytes) {
      assert.equal(this, cryptoSource);
      assert.ok(bytes instanceof Uint8Array);
      assert.equal(bytes.length, 16);
      calls++;
      bytes.set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
      return bytes;
    },
  };
  const value = createCheckoutIdempotencyKey(cryptoSource);
  assert.equal(value, '00010203-0405-4607-8809-0a0b0c0d0e0f');
  assert.match(value, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(calls, 1);
});

test('checkout can use the secure byte API if native UUID generation is restricted', () => {
  const value = createCheckoutIdempotencyKey({
    randomUUID() { throw new Error('Secure context required'); },
    getRandomValues(bytes) { bytes.fill(255); return bytes; },
  });
  assert.equal(value, 'ffffffff-ffff-4fff-bfff-ffffffffffff');
});

test('checkout fails clearly rather than using weak randomness when secure RNG is unavailable', () => {
  for (const cryptoSource of [null, {}, { randomUUID() { throw new Error('Restricted'); } }, { getRandomValues() { throw new Error('Unavailable'); } }]) {
    assert.throws(() => createCheckoutIdempotencyKey(cryptoSource), /cannot create a secure payment reference/);
  }
});
