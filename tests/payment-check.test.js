import test from 'node:test';
import assert from 'node:assert/strict';
import { runPaymentChecks } from '../scripts/check-payments.js';

const sandbox = { CASHFREE_ENV: 'sandbox', CASHFREE_APP_ID: 'TEST_app', CASHFREE_SECRET_KEY: 'private_test_secret', APP_URL: 'http://localhost:5173' };
const production = { CASHFREE_ENV: 'production', CASHFREE_APP_ID: 'live_app', CASHFREE_SECRET_KEY: 'private_live_secret', APP_URL: 'https://shop.example', UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 'private_storage_token' };
const probe = ['--verify-credentials'];

async function check(args = [], env = sandbox, fetchImpl = async () => { assert.fail('The offline check must not make network requests.'); }) {
  const output = [];
  const exitCode = await runPaymentChecks(args, { readEnvironment: async () => env, fetchImpl, log: line => output.push(line), error: line => output.push(line) });
  return { exitCode, output: output.join('\n') };
}

test('payment configuration remains offline unless credential verification is explicitly requested', async () => {
  const ready = await check();
  assert.equal(ready.exitCode, 0);
  assert.match(ready.output, /Payment configuration: ready/);
  assert.match(ready.output, /makes no network requests/);
  const blocked = await check([], {});
  assert.equal(blocked.exitCode, 1);
  assert.match(blocked.output, /CASHFREE_KEYS_MISSING/);
});

test('credential verification makes one authenticated GET to an unused reference in the selected environment', async () => {
  for (const [env, host] of [[sandbox, 'sandbox.cashfree.com'], [production, 'api.cashfree.com']]) {
    let calls = 0;
    const result = await check(probe, env, async (url, options) => {
      calls++;
      const parsed = new URL(url);
      assert.equal(parsed.origin, `https://${host}`);
      assert.match(parsed.pathname, /^\/pg\/orders\/vd_probe_[0-9a-f]{32}$/);
      assert.ok(parsed.pathname.split('/').pop().length <= 45);
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error', 'Credentials must never be forwarded to a redirected endpoint.');
      assert.equal(options.body, undefined);
      assert.equal(options.headers['x-client-id'], env.CASHFREE_APP_ID);
      assert.equal(options.headers['x-client-secret'], env.CASHFREE_SECRET_KEY);
      assert.equal(options.headers['x-api-version'], '2026-01-01');
      assert.ok(options.signal instanceof AbortSignal);
      assert.equal(options.signal.aborted, false);
      return new Response(JSON.stringify({ code: 'order_not_found', message: env.CASHFREE_SECRET_KEY }), { status: 404 });
    });
    assert.equal(calls, 1);
    assert.equal(result.exitCode, 0);
    assert.match(result.output, /Cashfree credentials: verified/);
    assert.match(result.output, /no order or payment created/);
    assert.equal(result.output.includes(env.CASHFREE_SECRET_KEY), false);
  }
});

test('a valid credential lookup does not hide independent URL or storage configuration failures', async () => {
  for (const [env, setupCode] of [
    [{ ...production, APP_URL: 'http://localhost:5173' }, 'CHECKOUT_URL_INVALID'],
    [{ ...production, UPSTASH_REDIS_REST_TOKEN: '' }, 'ORDER_STORAGE_MISSING'],
  ]) {
    let calls = 0;
    const result = await check(probe, env, async () => { calls++; return new Response('{"code":"order_not_found"}', { status: 404 }); });
    assert.equal(calls, 1);
    assert.equal(result.exitCode, 1);
    assert.match(result.output, new RegExp(setupCode));
    assert.match(result.output, /Cashfree credentials: verified/);
  }
});

test('invalid, missing and mixed-environment credentials prevent the authentication request', async () => {
  for (const env of [
    { ...sandbox, CASHFREE_ENV: 'live' },
    { ...sandbox, CASHFREE_SECRET_KEY: '' },
    { ...sandbox, CASHFREE_SECRET_KEY: 'cfsk_ma_prod_placeholder' },
  ]) {
    const result = await check(probe, env);
    assert.equal(result.exitCode, 1);
    assert.match(result.output, /Cashfree credentials: not checked/);
  }
});

test('credential rejection never prints provider details or secrets', async () => {
  for (const status of [401, 403]) {
    const result = await check(probe, sandbox, async () => new Response(JSON.stringify({ message: sandbox.CASHFREE_SECRET_KEY }), { status }));
    assert.equal(result.exitCode, 1);
    assert.match(result.output, status === 401 ? /Cashfree credentials: rejected/ : /Cashfree credentials: access denied/);
    assert.equal(result.output.includes(sandbox.CASHFREE_SECRET_KEY), false);
  }
});

test('only a 404 order_not_found response verifies authentication', async () => {
  for (const [status, body] of [[200, '{"code":"order_not_found"}'], [302, 'redirect'], [429, 'rate limited'], [500, 'error'], [404, '{"code":"other_error"}'], [404, '{"message":"order_not_found"}'], [404, 'invalid json']]) {
    let bodyRead = false;
    let cancelled = false;
    const result = await check(probe, sandbox, async () => ({
      status,
      body: { cancel: async () => { cancelled = true; } },
      json: async () => { bodyRead = true; return JSON.parse(body); },
    }));
    assert.equal(result.exitCode, 1);
    assert.match(result.output, /Cashfree credentials: not verified/);
    assert.equal(bodyRead, status === 404, 'Unexpected order responses must not be read or disclosed.');
    assert.equal(cancelled, status !== 404);
  }
});

test('network, timeout and redirect failures produce controlled diagnostics', async () => {
  for (const name of ['TypeError', 'TimeoutError', 'AbortError']) {
    const result = await check(probe, sandbox, async () => { const error = new Error(sandbox.CASHFREE_SECRET_KEY); error.name = name; throw error; });
    assert.equal(result.exitCode, 1);
    assert.match(result.output, /Cashfree credentials: not verified/);
    assert.equal(result.output.includes(sandbox.CASHFREE_SECRET_KEY), false);
  }
});

test('credential flag composes with file and Vercel options and preserves argument validation', async () => {
  let loadedFile;
  const output = [];
  const suppliedEnv = { ...sandbox, APP_URL: 'https://shop.example' };
  const exitCode = await runPaymentChecks(['--file', '.env.private', '--vercel', ...probe], {
    readEnvironment: async file => { loadedFile = file; return suppliedEnv; },
    fetchImpl: async () => new Response('{"code":"order_not_found"}', { status: 404 }),
    log: line => output.push(line),
  });
  assert.equal(loadedFile, '.env.private');
  assert.equal(exitCode, 1, 'Vercel requires durable storage separately from valid credentials.');
  assert.match(output.join('\n'), /ORDER_STORAGE_MISSING/);
  assert.match(output.join('\n'), /Cashfree credentials: verified/);
  assert.equal(Object.hasOwn(suppliedEnv, 'VERCEL'), false, 'The supplied environment must not be mutated.');
  for (const args of [['--file'], [...probe, ...probe], ['--unknown']]) assert.equal((await check(args)).exitCode, 2);
});
