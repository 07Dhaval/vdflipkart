import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCheckoutHandler, quoteItems, verifyWebhook } from '../server/checkout-api.js';
import { FileOrderStore, makeOrderStore, RedisOrderStore } from '../server/order-store.js';
import { parseCatalog } from '../src/catalog-parser.js';
import { createWebHandler } from '../api/checkout.js';

const env = { CASHFREE_APP_ID: 'test_app', CASHFREE_SECRET_KEY: 'test_secret', CASHFREE_ENV: 'sandbox', APP_URL: 'https://shop.example' };
const catalog = [{ id: '1', title: 'Test kettle', price: 278, originalPrice: 4155, stock: 30, image: '/images/electric-kettle.webp' }];
const details = (idempotencyKey = randomUUID()) => ({
  items: [{ id: '1', quantity: 2 }], idempotencyKey,
  customer: { name: 'Test Customer', phone: '9876543210', email: 'test@example.com' },
  address: { line1: '12 Test Road', line2: 'Near park', city: 'Pune', state: 'Maharashtra', pincode: '411001' },
});

class MemoryStore {
  constructor() { this.records = new Map(); this.writes = []; }
  async get(key) { return structuredClone(this.records.get(key) || null); }
  async set(key, value, { nx = false } = {}) {
    if (nx && this.records.has(key)) return false;
    this.records.set(key, structuredClone(value));
    this.writes.push(key);
    return true;
  }
  async release(key, token) { if (this.records.get(key) === token) this.records.delete(key); }
  async limit() { return true; }
}

async function request(handler, route, body, { method = 'POST', headers = {}, raw } = {}) {
  const content = raw ?? (body === undefined ? '' : JSON.stringify(body));
  const req = Readable.from([Buffer.from(content)]);
  req.url = '/api/checkout/' + route;
  req.method = method;
  req.headers = { 'content-type': 'application/json', origin: 'https://shop.example', ...headers };
  req.socket = { remoteAddress: '127.0.0.1' };
  let responseBody;
  const responseHeaders = {};
  const res = {
    statusCode: 200,
    setHeader(name, value) { responseHeaders[name] = value; },
    end(value) { responseBody = JSON.parse(value); },
  };
  await handler(req, res);
  return { status: res.statusCode, body: responseBody, headers: responseHeaders };
}

function mockProvider({ store, status = 'ACTIVE', amount = 556, onCreate } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const orderId = options.method === 'POST' ? JSON.parse(options.body).order_id : url.split('/').pop();
    if (options.method === 'POST') {
      if (onCreate) await onCreate({ orderId, options });
      assert.ok(await store.get('order:' + orderId), 'address/order must be stored before provider creation');
    }
    return { ok: true, json: async () => ({ order_id: orderId, order_amount: amount, order_currency: 'INR', order_status: status, payment_session_id: 'session_test' }) };
  };
  return { calls, fetchImpl };
}

test('trusted CSV parser preserves product IDs, prices, image fields and multiline features', async () => {
  const products = parseCatalog(await readFile(new URL('../src/reference.csv', import.meta.url), 'utf8'));
  assert.equal(products.length, 50);
  assert.equal(products[0].id, '1');
  assert.equal(products[0].price, 278);
  assert.ok(products.every(product => product.stock === 30 && Number.isFinite(product.price)));
});

test('quote uses authoritative prices and rejects price tampering, duplicate IDs and invalid quantities', () => {
  assert.equal(quoteItems([{ id: '1', quantity: 2 }], catalog).total, 556);
  for (const items of [[], [{ id: '1', quantity: 1, price: 1 }], [{ id: '1', quantity: -1 }], [{ id: '1', quantity: 31 }], [{ id: '1', quantity: 1.5 }], [{ id: 'missing', quantity: 1 }], [{ id: '1', quantity: 1 }, { id: '1', quantity: 1 }]]) assert.throws(() => quoteItems(items, catalog));
});

test('missing credentials disable payment while quote remains available', async () => {
  const handler = createCheckoutHandler({ env: {}, catalog, store: new MemoryStore() });
  const config = await request(handler, 'config', undefined, { method: 'GET' });
  assert.equal(config.body.enabled, false);
  const quote = await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] }, { headers: { origin: 'http://localhost:5173' } });
  assert.equal(quote.status, 200);
  const order = await request(handler, 'orders', details(), { headers: { origin: 'http://localhost:5173' } });
  assert.equal(order.status, 503);
});

test('recognized Cashfree credential markers prevent mixed-environment payment attempts', async () => {
  let providerCalls = 0;
  const handler = createCheckoutHandler({
    env: { ...env, CASHFREE_ENV: 'sandbox', CASHFREE_APP_ID: 'TEST_app', CASHFREE_SECRET_KEY: 'cfsk_ma_prod_placeholder' },
    catalog,
    store: new MemoryStore(),
    fetchImpl: async () => { providerCalls++; assert.fail('Mismatched credentials must not be sent to Cashfree.'); },
  });
  const config = await request(handler, 'config', undefined, { method: 'GET' });
  assert.equal(config.body.enabled, false);
  assert.equal(config.body.setupCode, 'CASHFREE_ENVIRONMENT_MISMATCH');
  assert.match(config.body.message, /same Sandbox or Production environment/);
  assert.equal((await request(handler, 'orders', details())).status, 503);
  assert.equal(providerCalls, 0);
});

test('invalid Redis configuration disables payments safely without hiding public quotes', async () => {
  for (const url of ['not-a-url', 'http://redis.example', 'https://user:password@redis.example']) {
    let calls = 0;
    const handler = createCheckoutHandler({
      env: { ...env, VERCEL: '1', UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: 'test_storage_token' },
      catalog,
      fetchImpl: async () => { calls++; throw new Error('Sensitive provider or storage detail'); },
    });
    const config = await request(handler, 'config', undefined, { method: 'GET' });
    assert.equal(config.status, 200);
    assert.equal(config.body.enabled, false);
    assert.equal(config.body.setupCode, 'ORDER_STORAGE_INVALID');
    assert.equal(JSON.stringify(config.body).includes(url), false);
    const quote = await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] });
    assert.equal(quote.status, 200);
    assert.equal(quote.body.total, 278);
    assert.equal((await request(handler, 'orders', details())).status, 503);
    assert.equal(calls, 0, 'No provider or storage calls may occur with invalid persistence configuration.');
  }
});

test('Vercel without durable storage still serves quotes but cannot create a payable order', async () => {
  let called = false;
  const handler = createCheckoutHandler({ env: { ...env, VERCEL: '1' }, catalog, fetchImpl: async () => { called = true; } });
  const config = await request(handler, 'config', undefined, { method: 'GET' });
  assert.equal(config.body.enabled, false);
  assert.equal(config.body.setupCode, 'ORDER_STORAGE_MISSING');
  assert.equal((await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] })).status, 200);
  assert.equal((await request(handler, 'orders', details())).status, 503);
  assert.equal(called, false);
});

test('Redis authentication and network failures do not affect quotes or permit payment operations', async () => {
  for (const failure of ['authentication', 'network']) {
    const storageCalls = [];
    const handler = createCheckoutHandler({
      env: { ...env, VERCEL: '1', UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 'test_storage_token' },
      catalog,
      fetchImpl: async url => {
        assert.equal(url, 'https://redis.example', 'The payment provider must never be called when durable storage fails.');
        storageCalls.push(url);
        if (failure === 'network') throw new Error('Sensitive network detail');
        return { ok: false, status: 401 };
      },
    });
    const quote = await request(handler, 'quote', { items: [{ id: '1', quantity: 2 }] });
    assert.equal(quote.status, 200);
    assert.equal(quote.body.total, 556);
    assert.equal(storageCalls.length, 0);
    const created = await request(handler, 'orders', details());
    assert.equal(created.status, 503);
    assert.equal(created.body.error.code, 'CHECKOUT_UNAVAILABLE');
    assert.equal(JSON.stringify(created.body).includes('Sensitive'), false);
    assert.equal((await request(handler, 'status', { orderId: 'vd_unavailable', orderToken: 'a'.repeat(64) })).status, 503);
    const raw = JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: 'vd_unavailable' }, payment: { cf_payment_id: '1', payment_status: 'SUCCESS' } } });
    const timestamp = String(Date.now());
    const signature = createHmac('sha256', env.CASHFREE_SECRET_KEY).update(timestamp).update(raw).digest('base64');
    assert.equal((await request(handler, 'webhook', undefined, { raw, headers: { 'x-webhook-timestamp': timestamp, 'x-webhook-signature': signature } })).status, 503);
    const callsAfterFailures = storageCalls.length;
    assert.equal((await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] })).status, 200);
    assert.equal(storageCalls.length, callsAfterFailures, 'Public quotes must not perform storage requests.');
  }
});

test('public quote limits expire locally while private order limits still use durable storage', async () => {
  let timestamp = Date.now();
  let privateLimits = 0;
  const store = new MemoryStore();
  store.limit = async () => { privateLimits++; return false; };
  const handler = createCheckoutHandler({ env, catalog, store, now: () => new Date(timestamp), fetchImpl: async () => { assert.fail('Rate-limited checkout must not contact Cashfree.'); } });
  for (let index = 0; index < 90; index++) assert.equal((await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] })).status, 200);
  const blocked = await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers['Retry-After'], '60');
  assert.equal(privateLimits, 0);
  timestamp += 60001;
  assert.equal((await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] })).status, 200);
  assert.equal((await request(handler, 'orders', details())).status, 429);
  assert.equal(privateLimits, 1);
});

test('production refuses local storage, missing APP_URL and insecure deployment URLs', async () => {
  assert.equal(makeOrderStore({ NODE_ENV: 'production' }), null);
  assert.equal(makeOrderStore({ CASHFREE_ENV: 'production' }), null);
  assert.equal(makeOrderStore({ VERCEL: '1' }), null);
  for (const override of [{ NODE_ENV: 'production', APP_URL: '' }, { CASHFREE_ENV: 'production', APP_URL: 'http://shop.example' }]) {
    const handler = createCheckoutHandler({ env: { ...env, ...override }, catalog, store: new MemoryStore() });
    assert.equal((await request(handler, 'config', undefined, { method: 'GET' })).body.enabled, false);
  }
});

test('LAN checkout accepts the private address serving the request and keeps payment returns on that origin', async () => {
  const store = new MemoryStore();
  const provider = mockProvider({ store });
  const handler = createCheckoutHandler({ env: { ...env, APP_URL: 'http://localhost:5173' }, catalog, store, fetchImpl: provider.fetchImpl });
  const headers = { origin: 'http://192.168.31.216:5173', host: '192.168.31.216:5173', 'sec-fetch-site': 'same-origin' };
  const quote = await request(handler, 'quote', { items: [{ id: '1', quantity: 2 }] }, { headers });
  assert.equal(quote.status, 200);
  assert.equal(quote.body.total, 556);
  const created = await request(handler, 'orders', details(), { headers });
  assert.equal(created.status, 200);
  const payload = JSON.parse(provider.calls[0].options.body);
  assert.equal(payload.order_meta.return_url, `http://192.168.31.216:5173/payment-status?order_id=${created.body.orderId}`);
  assert.equal(payload.order_meta.notify_url, undefined);
});

test('development accepts matching loopback/private origins and rejects a different host, port or forwarded host', async () => {
  const handler = createCheckoutHandler({ env: {}, catalog, store: new MemoryStore() });
  const body = { items: [{ id: '1', quantity: 1 }] };
  for (const host of ['localhost:5174', '127.0.0.1:5174', '192.168.31.216:5173', '10.0.0.8:5173', '172.16.0.2:5173', '[::1]:5173', '[fd00::12]:5173']) {
    assert.equal((await request(handler, 'quote', body, { headers: { origin: `http://${host}`, host } })).status, 200, host);
  }
  for (const headers of [
    { origin: 'http://192.168.31.216:5173', host: 'localhost:5173' },
    { origin: 'http://192.168.31.216:5174', host: '192.168.31.216:5173' },
    { origin: 'http://192.168.31.215:5173', host: '192.168.31.216:5173' },
    { origin: 'http://attacker.example:5173', host: 'attacker.example:5173', 'sec-fetch-site': 'same-origin' },
    { origin: 'http://192.168.31.216:5173', host: 'localhost:5173', 'x-forwarded-host': '192.168.31.216:5173' },
    { origin: 'http://192.168.31.216:5173', host: '192.168.31.216:5173', 'sec-fetch-site': 'cross-site' },
  ]) assert.equal((await request(handler, 'quote', body, { headers })).status, 403);
});

test('an explicit private HTTP APP_URL is valid only for local sandbox development', async () => {
  for (const override of [{}, { NODE_ENV: 'production' }, { CASHFREE_ENV: 'production' }, { VERCEL: '1' }]) {
    const handler = createCheckoutHandler({ env: { ...env, APP_URL: 'http://192.168.31.216:5173', ...override }, catalog, store: new MemoryStore() });
    const config = await request(handler, 'config', undefined, { method: 'GET' });
    assert.equal(config.body.enabled, Object.keys(override).length === 0);
  }
});

test('local live-mode quotes remain available without permitting private payment requests over HTTP', async () => {
  const liveEnv = { ...env, CASHFREE_ENV: 'production', CASHFREE_APP_ID: 'LIVE_app', CASHFREE_SECRET_KEY: 'cfsk_ma_prod_placeholder', APP_URL: 'http://localhost:5173' };
  const handler = createCheckoutHandler({ env: liveEnv, catalog, fetchImpl: async () => assert.fail('Local HTTP review must not contact the payment provider.') });
  const headers = { origin: 'http://localhost:5173', host: 'localhost:5173', 'sec-fetch-site': 'same-origin' };
  const config = await request(handler, 'config', undefined, { method: 'GET' });
  assert.equal(config.body.enabled, false);
  assert.equal(config.body.setupCode, 'CHECKOUT_URL_INVALID');
  const quote = await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] }, { headers });
  assert.equal(quote.status, 200);
  assert.equal(quote.body.total, 278);
  assert.equal((await request(handler, 'orders', details(), { headers })).status, 403);
  assert.equal((await request(handler, 'status', {}, { headers })).status, 403);
  for (const untrusted of [
    { ...headers, host: 'localhost:5174' },
    { ...headers, origin: 'http://192.168.1.20:5173' },
    { ...headers, 'sec-fetch-site': 'cross-site' },
  ]) assert.equal((await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] }, { headers: untrusted })).status, 403);
  for (const deployment of [{ VERCEL: '1' }, { NODE_ENV: 'production' }]) {
    const deployed = createCheckoutHandler({ env: { ...liveEnv, ...deployment }, catalog });
    assert.equal((await request(deployed, 'quote', { items: [{ id: '1', quantity: 1 }] }, { headers })).status, 403);
  }
});

test('Vercel trusts only server-configured deployment domains and preserves each trusted checkout origin', async () => {
  const deploymentEnv = { ...env, APP_URL: '', VERCEL: '1', VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'vdflipkart.vercel.app', VERCEL_URL: 'vdflipkart-test-project.vercel.app', VERCEL_BRANCH_URL: 'vdflipkart-git-main-project.vercel.app' };
  const store = new MemoryStore();
  const provider = mockProvider({ store });
  const handler = createCheckoutHandler({ env: deploymentEnv, catalog, store, fetchImpl: provider.fetchImpl });
  assert.equal((await request(handler, 'config', undefined, { method: 'GET' })).body.enabled, true);
  for (const host of [deploymentEnv.VERCEL_PROJECT_PRODUCTION_URL, deploymentEnv.VERCEL_URL, deploymentEnv.VERCEL_BRANCH_URL]) {
    const created = await request(handler, 'orders', details(), { headers: { origin: `https://${host}`, host, 'sec-fetch-site': 'same-origin' } });
    assert.equal(created.status, 200);
    const payload = JSON.parse(provider.calls.at(-1).options.body);
    assert.equal(payload.order_meta.return_url, `https://${host}/payment-status?order_id=${created.body.orderId}`);
    assert.equal(payload.order_meta.notify_url, `https://${host}/api/checkout/webhook`);
  }
  for (const origin of ['https://attacker.example', 'https://vdflipkart.vercel.app.attacker.example', 'https://unrelated.vercel.app', 'http://192.168.31.216:5173']) {
    assert.equal((await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] }, { headers: { origin, host: new URL(origin).host } })).status, 403);
  }
});

test('an invalid production APP_URL does not block quotes from a trusted Vercel domain or enable payment', async () => {
  const handler = createCheckoutHandler({ env: { ...env, APP_URL: 'http://localhost:5173', VERCEL: '1', VERCEL_PROJECT_PRODUCTION_URL: 'vdflipkart.vercel.app' }, catalog, store: new MemoryStore() });
  assert.equal((await request(handler, 'config', undefined, { method: 'GET' })).body.enabled, false);
  const quote = await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] }, { headers: { origin: 'https://vdflipkart.vercel.app', host: 'vdflipkart.vercel.app' } });
  assert.equal(quote.status, 200);
});

test('malformed input, unsupported content type, cross-site requests and excess body size are rejected', async () => {
  const handler = createCheckoutHandler({ env, catalog, store: new MemoryStore() });
  assert.equal((await request(handler, 'quote', null, { raw: '{broken' })).status, 400);
  assert.equal((await request(handler, 'quote', {}, { headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await request(handler, 'orders', details(), { headers: { origin: 'https://attacker.example' } })).status, 403);
  assert.equal((await request(handler, 'orders', details(), { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await request(handler, 'quote', {}, { raw: 'x'.repeat(32769) })).status, 413);
  assert.equal((await request(handler, 'orders', { ...details(), total: 1 })).status, 400);
  assert.equal((await request(handler, 'orders', { ...details(), customer: { name: 'A', phone: '123' } })).status, 400);
});

test('order creation stores delivery details first, uses provider idempotency and returns only checkout fields', async () => {
  const store = new MemoryStore();
  const provider = mockProvider({ store });
  const handler = createCheckoutHandler({ env, catalog, store, fetchImpl: provider.fetchImpl });
  const body = details();
  const first = await request(handler, 'orders', body);
  assert.equal(first.status, 200);
  assert.equal(first.body.total, 556);
  assert.notEqual(first.body.orderId, 'vd_' + body.idempotencyKey.replaceAll('-', ''), 'public order ID must not reveal the retry key');
  assert.match(first.body.orderToken, /^[0-9a-f]{64}$/);
  assert.equal(first.body.customer, undefined);
  assert.equal(first.body.address, undefined);
  const payload = JSON.parse(provider.calls[0].options.body);
  assert.equal(payload.order_amount, 556);
  assert.equal(payload.customer_details.customer_phone, body.customer.phone);
  assert.equal(payload.cart_details.customer_shipping_address.address_1, body.address.line1);
  assert.equal(Object.hasOwn(payload.cart_details, 'shipping_charge'), false, 'Cashfree rejects an explicit zero shipping charge; free delivery must omit this optional field.');
  assert.equal(payload.order_meta.return_url, `https://shop.example/payment-status?order_id=${first.body.orderId}`);
  assert.equal(payload.order_meta.notify_url, 'https://shop.example/api/checkout/webhook');
  assert.equal(provider.calls[0].options.headers['x-idempotency-key'], body.idempotencyKey);
  assert.equal(provider.calls[0].options.headers['x-api-version'], '2026-01-01');
  assert.ok(provider.calls[0].url.startsWith('https://sandbox.cashfree.com/pg/'));
  const retry = await request(handler, 'orders', body);
  assert.deepEqual(retry.body, first.body);
  assert.equal(provider.calls.length, 1);
  const changed = await request(handler, 'orders', { ...body, items: [{ id: '1', quantity: 1 }] });
  assert.equal(changed.status, 409);
});

test('simultaneous submissions cannot create a second provider order', async () => {
  const store = new MemoryStore();
  let unlock;
  const provider = mockProvider({ store, onCreate: () => new Promise(resolve => { unlock = resolve; }) });
  const handler = createCheckoutHandler({ env, catalog, store, fetchImpl: provider.fetchImpl });
  const body = details();
  const first = request(handler, 'orders', body);
  while (!unlock) await new Promise(resolve => setImmediate(resolve));
  const second = await request(handler, 'orders', body);
  assert.equal(second.status, 409);
  unlock();
  assert.equal((await first).status, 200);
  assert.equal(provider.calls.length, 1);
});

test('provider failure retains order for the same-key retry without leaking provider errors', async () => {
  const store = new MemoryStore();
  let calls = 0;
  const handler = createCheckoutHandler({ env, catalog, store, fetchImpl: async () => { calls++; return { ok: false, status: 401 }; } });
  const body = details();
  const response = await request(handler, 'orders', body);
  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'CASHFREE_CREDENTIALS_REJECTED');
  assert.match(response.body.error.message, /same Cashfree environment/);
  assert.equal(response.body.error.message.includes(env.CASHFREE_SECRET_KEY), false);
  assert.equal(calls, 1);
  assert.equal(JSON.stringify(response.body).includes(env.CASHFREE_SECRET_KEY), false);
  const record = [...store.records.values()].find(value => typeof value === 'object');
  assert.equal(record.status, 'PENDING');
  assert.equal(record.address.pincode, '411001');
});

test('browser status requires an order token, verifies amount and currency, and never treats ACTIVE as paid', async () => {
  const store = new MemoryStore();
  const provider = mockProvider({ store });
  const handler = createCheckoutHandler({ env, catalog, store, fetchImpl: provider.fetchImpl });
  const { body: created } = await request(handler, 'orders', details());
  const body = { orderId: created.orderId, orderToken: created.orderToken };
  assert.equal((await request(handler, 'status', { ...body, orderToken: '0'.repeat(64) })).status, 404);
  const active = await request(handler, 'status', body);
  assert.equal(active.body.status, 'ACTIVE');
  assert.equal(active.body.address, undefined);
  assert.equal(active.body.orderToken, undefined);
  const mismatched = createCheckoutHandler({ env, catalog, store, fetchImpl: mockProvider({ store, status: 'PAID', amount: 1 }).fetchImpl });
  assert.equal((await request(mismatched, 'status', body)).status, 502);
  const paidHandler = createCheckoutHandler({ env, catalog, store, fetchImpl: mockProvider({ store, status: 'PAID' }).fetchImpl });
  assert.equal((await request(paidHandler, 'status', body)).body.status, 'PAID');
  assert.equal((await request(handler, 'status', body)).body.status, 'PAID', 'a confirmed paid order cannot regress');
});

test('expired, terminated and pending orders stay unpaid; wrong currency fails verification', async () => {
  for (const status of ['EXPIRED', 'TERMINATED', 'PENDING']) {
    const store = new MemoryStore();
    const initial = createCheckoutHandler({ env, catalog, store, fetchImpl: mockProvider({ store }).fetchImpl });
    const { body: created } = await request(initial, 'orders', details());
    const api = createCheckoutHandler({ env, catalog, store, fetchImpl: mockProvider({ store, status }).fetchImpl });
    const response = await request(api, 'status', { orderId: created.orderId, orderToken: created.orderToken });
    assert.equal(response.status, 200);
    assert.equal(response.body.status, status);
    assert.equal((await store.get('order:' + created.orderId)).paidAt, undefined);
    const mismatched = createCheckoutHandler({ env, catalog, store, fetchImpl: async () => ({ ok: true, json: async () => ({ order_id: created.orderId, order_amount: 556, order_currency: 'USD', order_status: 'PAID' }) }) });
    assert.equal((await request(mismatched, 'status', { orderId: created.orderId, orderToken: created.orderToken })).status, 502);
  }
});

test('webhook signature covers timestamp plus raw bytes and rejects a changed body', () => {
  const raw = Buffer.from('{"amount":556.00}');
  const timestamp = String(Date.now());
  const signature = createHmac('sha256', env.CASHFREE_SECRET_KEY).update(timestamp).update(raw).digest('base64');
  assert.equal(verifyWebhook(raw, timestamp, signature, env.CASHFREE_SECRET_KEY), true);
  assert.equal(verifyWebhook(Buffer.from('{"amount":556}'), timestamp, signature, env.CASHFREE_SECRET_KEY), false);
  assert.equal(verifyWebhook(raw, timestamp, '', env.CASHFREE_SECRET_KEY), false);
});

test('signed webhook verifies provider status, persists once, and never marks an unverified or failed attempt paid', async () => {
  const store = new MemoryStore();
  const provider = mockProvider({ store });
  const handler = createCheckoutHandler({ env, catalog, store, fetchImpl: provider.fetchImpl });
  const { body: created } = await request(handler, 'orders', details());
  const raw = JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: created.orderId }, payment: { cf_payment_id: '123', payment_status: 'SUCCESS' } } });
  const timestamp = String(Date.now());
  const headers = { 'x-webhook-timestamp': timestamp, 'x-webhook-signature': createHmac('sha256', env.CASHFREE_SECRET_KEY).update(timestamp).update(raw).digest('base64'), origin: undefined };
  assert.equal((await request(handler, 'webhook', undefined, { raw, headers: { ...headers, 'x-webhook-signature': 'invalid' } })).status, 401);
  assert.equal((await request(handler, 'webhook', undefined, { raw, headers })).status, 503);
  let stored = await store.get('order:' + created.orderId);
  assert.equal(stored.status, 'ACTIVE', 'a signed success event alone is insufficient');
  assert.equal(stored.webhookEvents, undefined, 'unconfirmed successes must be retried, not deduplicated permanently');
  const paidProvider = mockProvider({ store, status: 'PAID' });
  const paidHandler = createCheckoutHandler({ env, catalog, store, fetchImpl: paidProvider.fetchImpl });
  assert.equal((await request(paidHandler, 'webhook', undefined, { raw, headers })).status, 200);
  const calls = paidProvider.calls.length;
  assert.equal((await request(paidHandler, 'webhook', undefined, { raw, headers })).status, 200);
  assert.equal(paidProvider.calls.length, calls, 'duplicate webhook is acknowledged without repeating its update');
  const paidRaw = JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: created.orderId }, payment: { cf_payment_id: '456', payment_status: 'SUCCESS' } } });
  const paidHeaders = { ...headers, 'x-webhook-signature': createHmac('sha256', env.CASHFREE_SECRET_KEY).update(timestamp).update(paidRaw).digest('base64') };
  assert.equal((await request(paidHandler, 'webhook', undefined, { raw: paidRaw, headers: paidHeaders })).status, 200);
  stored = await store.get('order:' + created.orderId);
  assert.equal(stored.status, 'PAID');
  assert.equal(stored.webhookEvents.length, 2);
});

test('switching sandbox to production cannot reuse an old paid order or its checkout session', async () => {
  const store = new MemoryStore();
  const provider = mockProvider({ store });
  const sandbox = createCheckoutHandler({ env, catalog, store, fetchImpl: provider.fetchImpl });
  const body = details();
  const { body: created } = await request(sandbox, 'orders', body);
  const stored = await store.get('order:' + created.orderId);
  await store.set('order:' + created.orderId, { ...stored, status: 'PAID' });
  const production = createCheckoutHandler({ env: { ...env, CASHFREE_ENV: 'production', CASHFREE_APP_ID: 'LIVE_app', CASHFREE_SECRET_KEY: 'cfsk_ma_prod_placeholder' }, catalog, store, fetchImpl: provider.fetchImpl });
  assert.equal((await request(production, 'status', { orderId: created.orderId, orderToken: created.orderToken })).status, 404);
  const { body: live } = await request(production, 'orders', body);
  assert.notEqual(live.orderId, created.orderId);
  assert.equal(live.mode, 'production');
  assert.ok(provider.calls.at(-1).url.startsWith('https://api.cashfree.com/pg/'));
});

test('Vercel Web Request adapter creates orders and preserves webhook decimal bytes exactly', async () => {
  const store = new MemoryStore();
  const provider = mockProvider({ store, status: 'PAID' });
  const api = createWebHandler(createCheckoutHandler({ env, catalog, store, fetchImpl: provider.fetchImpl }));
  const createdResponse = await api(new Request('https://shop.example/api/checkout?route=orders', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://shop.example' }, body: JSON.stringify(details()) }));
  assert.equal(createdResponse.status, 200);
  const created = await createdResponse.json();
  const raw = `{"type":"PAYMENT_SUCCESS_WEBHOOK","data":{"order":{"order_id":"${created.orderId}","order_amount":556.00},"payment":{"cf_payment_id":"900","payment_status":"SUCCESS"}}}`;
  const timestamp = String(Date.now());
  const signature = createHmac('sha256', env.CASHFREE_SECRET_KEY).update(timestamp).update(raw).digest('base64');
  const response = await api(new Request('https://shop.example/api/checkout?route=webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-timestamp': timestamp, 'x-webhook-signature': signature }, body: raw }));
  assert.equal(response.status, 200);
  assert.equal((await store.get('order:' + created.orderId)).status, 'PAID');
  const config = await api(new Request('https://shop.example/api/checkout?route=config'));
  assert.equal((await config.json()).enabled, true);
});

test('storage failures prevent payable order creation', async () => {
  const store = new MemoryStore();
  store.set = async () => { throw new Error('Sensitive storage detail'); };
  let called = false;
  const handler = createCheckoutHandler({ env, catalog, store, fetchImpl: async () => { called = true; } });
  const response = await request(handler, 'orders', details());
  assert.equal(response.status, 503);
  assert.equal(called, false);
  assert.equal(JSON.stringify(response.body).includes('Sensitive storage detail'), false);
});

test('Redis storage uses atomic claim and expiring rate counters', async () => {
  const commands = [];
  const store = new RedisOrderStore('https://redis.example', 'test_token', async (_url, options) => {
    const command = JSON.parse(options.body); commands.push(command);
    return { ok: true, json: async () => ({ result: command[0] === 'SET' ? 'OK' : 1 }) };
  });
  assert.equal(await store.set('lock:one', 'token', { nx: true, ttl: 60 }), true);
  assert.deepEqual(commands[0].slice(-3), ['NX', 'EX', '60']);
  assert.equal(await store.limit('ip', 10, 60), true);
  assert.equal(commands[1][0], 'EVAL');
});

test('Redis environment aliases keep URL/token pairs intact and prefer a complete explicit Upstash pair', async () => {
  const marketplace = { KV_REST_API_URL: 'https://marketplace-redis.example', KV_REST_API_TOKEN: 'test_marketplace_token' };
  const primary = { UPSTASH_REDIS_REST_URL: 'https://primary-redis.example', UPSTASH_REDIS_REST_TOKEN: 'test_primary_token' };
  const cases = [
    { variables: { ...primary, ...marketplace }, url: primary.UPSTASH_REDIS_REST_URL, token: primary.UPSTASH_REDIS_REST_TOKEN },
    { variables: { ...marketplace, UPSTASH_REDIS_REST_URL: primary.UPSTASH_REDIS_REST_URL }, url: marketplace.KV_REST_API_URL, token: marketplace.KV_REST_API_TOKEN },
    { variables: { ...marketplace, UPSTASH_REDIS_REST_TOKEN: primary.UPSTASH_REDIS_REST_TOKEN }, url: marketplace.KV_REST_API_URL, token: marketplace.KV_REST_API_TOKEN },
    { variables: marketplace, url: marketplace.KV_REST_API_URL, token: marketplace.KV_REST_API_TOKEN },
  ];
  for (const { variables, url, token } of cases) {
    let calls = 0;
    const store = makeOrderStore({ VERCEL: '1', ...variables }, async (requestUrl, options) => {
      calls++;
      assert.equal(requestUrl, url);
      assert.equal(options.headers.Authorization, `Bearer ${token}`);
      assert.deepEqual(JSON.parse(options.body), ['GET', 'vd:checkout:order:alias']);
      return { ok: true, json: async () => ({ result: null }) };
    });
    assert.ok(store instanceof RedisOrderStore);
    assert.equal(await store.get('order:alias'), null);
    assert.equal(calls, 1);
  }
});

test('partial Redis pairs are never mixed and an invalid complete primary pair does not silently fall back', async () => {
  assert.equal(makeOrderStore({ VERCEL: '1', UPSTASH_REDIS_REST_URL: 'https://primary-redis.example', KV_REST_API_TOKEN: 'test_marketplace_token' }), null);
  assert.equal(makeOrderStore({ VERCEL: '1', UPSTASH_REDIS_REST_TOKEN: 'test_primary_token', KV_REST_API_URL: 'https://marketplace-redis.example' }), null);
  assert.throws(() => makeOrderStore({ VERCEL: '1', UPSTASH_REDIS_REST_URL: 'http://insecure-primary.example', UPSTASH_REDIS_REST_TOKEN: 'test_primary_token', KV_REST_API_URL: 'https://marketplace-redis.example', KV_REST_API_TOKEN: 'test_marketplace_token' }), /secure Redis REST URL/);
});

test('Vercel Marketplace KV variables enable configured checkout and preserve durable order rate limits', async () => {
  const calls = [];
  const handler = createCheckoutHandler({
    env: { ...env, VERCEL: '1', KV_REST_API_URL: 'https://marketplace-redis.example', KV_REST_API_TOKEN: 'test_marketplace_token' },
    catalog,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://marketplace-redis.example', 'A rate-limited order must not contact Cashfree.');
      assert.equal(options.headers.Authorization, 'Bearer test_marketplace_token');
      const command = JSON.parse(options.body);
      assert.equal(command[0], 'EVAL');
      calls.push(command);
      return { ok: true, json: async () => ({ result: 11 }) };
    },
  });
  const config = await request(handler, 'config', undefined, { method: 'GET' });
  assert.equal(config.status, 200);
  assert.equal(config.body.enabled, true);
  assert.equal((await request(handler, 'quote', { items: [{ id: '1', quantity: 1 }] })).status, 200);
  assert.equal(calls.length, 0, 'Configuration and quotes must not make Redis requests.');
  assert.equal((await request(handler, 'orders', details())).status, 429);
  assert.equal(calls.length, 1);
});

test('development file store persists across instances and supports exclusive claims', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vd-checkout-test-'));
  try {
    const store = new FileOrderStore(directory);
    assert.equal(await store.set('order:test', { status: 'PENDING', amount: 278 }, { nx: true }), true);
    assert.equal(await store.set('order:test', { status: 'PAID' }, { nx: true }), false);
    assert.deepEqual(await new FileOrderStore(directory).get('order:test'), { status: 'PENDING', amount: 278 });
    await store.set('lock:test', 'token', { nx: true, ttl: 60 });
    await store.release('lock:test', 'different');
    assert.equal(await store.get('lock:test'), 'token');
    await store.release('lock:test', 'token');
    assert.equal(await store.get('lock:test'), null);
  } finally {
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(resolved).startsWith('vd-checkout-test-'));
    await rm(resolved, { recursive: true, force: true });
  }
});
