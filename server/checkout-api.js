import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { parseCatalog } from '../src/catalog-parser.js';
import { makeOrderStore } from './order-store.js';

const MAX_BODY = 32 * 1024;
const ID = /^[a-zA-Z0-9_-]{3,45}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hash = value => createHash('sha256').update(value).digest('hex');
const cents = value => Math.round(Number(value) * 100);
const equal = (a, b) => {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && timingSafeEqual(left, right);
};

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const invalid = message => { throw new HttpError(400, 'INVALID_REQUEST', message); };
const unavailable = message => { throw new HttpError(503, 'PAYMENT_NOT_CONFIGURED', message); };

function text(value, label, minimum, maximum, optional = false) {
  if (optional && (value === undefined || value === '')) return '';
  if (typeof value !== 'string' || value.trim().length < minimum || value.trim().length > maximum || /[\u0000-\u001f]/.test(value)) invalid(`Enter a valid ${label}.`);
  return value.trim();
}

const isProduction = env => Boolean(env.VERCEL || env.NODE_ENV === 'production' || env.CASHFREE_ENV === 'production');

function isLocalHostname(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host === '::1') return true;
  if (isIP(host) === 4) {
    const [first, second] = host.split('.').map(Number);
    return first === 127 || first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
  }
  return isIP(host) === 6 && /^(fc|fd)/.test(host);
}

function parseOrigin(value, allowLocalHttp = false) {
  try {
    const url = new URL(value);
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && allowLocalHttp && isLocalHostname(url.hostname))) || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    return url.origin;
  } catch { return null; }
}

function vercelOrigins(env) {
  if (!env.VERCEL) return [];
  const domains = env.VERCEL_ENV === 'preview'
    ? [env.VERCEL_BRANCH_URL, env.VERCEL_URL, env.VERCEL_PROJECT_PRODUCTION_URL]
    : [env.VERCEL_PROJECT_PRODUCTION_URL, env.VERCEL_URL, env.VERCEL_BRANCH_URL];
  return domains.filter(value => typeof value === 'string' && /^[a-z0-9.-]+$/i.test(value))
    .map(domain => parseOrigin(`https://${domain}`)).filter(Boolean);
}

function originFor(env) {
  if (env.APP_URL?.trim()) return parseOrigin(env.APP_URL.trim(), !isProduction(env));
  return vercelOrigins(env)[0] || (isProduction(env) ? null : 'http://localhost:5173');
}

function checkOrigin(req, env, publicQuote = false) {
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'Open checkout from this store.');
  const supplied = req.headers.origin;
  if (!supplied) return originFor(env);
  // A local developer can still review public product prices while live
  // checkout is blocked pending its HTTPS URL and durable storage settings.
  const allowLocal = !isProduction(env) || (publicQuote && !env.VERCEL && env.NODE_ENV !== 'production');
  const parsed = parseOrigin(supplied, allowLocal);
  if (parsed && [originFor(env), ...vercelOrigins(env)].includes(parsed)) return parsed;
  if (parsed && allowLocal && isLocalHostname(new URL(parsed).hostname)) {
    // Only the private address actually serving this request is trusted. A
    // different private IP/port or an untrusted forwarded host is not enough.
    const protocol = req.socket?.encrypted ? 'https:' : 'http:';
    const servingOrigin = parseOrigin(`${protocol}//${req.headers.host}`, true);
    if (parsed === servingOrigin) return parsed;
  }
  throw new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'Open checkout from this store.');
}

async function readBody(req) {
  if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) throw new HttpError(415, 'JSON_REQUIRED', 'Send checkout details as JSON.');
  if (Number(req.headers['content-length']) > MAX_BODY) throw new HttpError(413, 'BODY_TOO_LARGE', 'Checkout details are too large.');
  // Never access an HTTP helper's lazy req.body getter: it may parse JSON and
  // alter the bytes that Cashfree signed. Normal requests are read as streams.
  if (req.readableEnded || typeof req[Symbol.asyncIterator] !== 'function') {
    const supplied = Object.getOwnPropertyDescriptor(req, 'body')?.value;
    if (!Buffer.isBuffer(supplied) && typeof supplied !== 'string') throw new HttpError(400, 'RAW_BODY_REQUIRED', 'Request body parsing is not configured correctly.');
    const body = Buffer.from(supplied);
    if (body.length > MAX_BODY) throw new HttpError(413, 'BODY_TOO_LARGE', 'Checkout details are too large.');
    return body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_BODY) throw new HttpError(413, 'BODY_TOO_LARGE', 'Checkout details are too large.');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function jsonBody(raw) {
  try {
    const value = JSON.parse(raw.toString('utf8'));
    if (!value || Array.isArray(value) || typeof value !== 'object') invalid('Enter valid checkout details.');
    return value;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    invalid('Enter valid checkout details.');
  }
}

export function quoteItems(input, catalog) {
  if (!Array.isArray(input) || !input.length || input.length > Math.min(catalog.length, 200)) invalid('Choose valid products from this store.');
  const seen = new Set();
  const items = input.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(key => !['id', 'quantity'].includes(key))) invalid('Send only product IDs and quantities; prices are calculated by the store.');
    if (typeof item.id !== 'string' || seen.has(item.id)) invalid('Each product must have a unique ID.');
    seen.add(item.id);
    const product = catalog.find(candidate => candidate.id === item.id);
    if (!product || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > Math.min(product.stock, 30)) invalid('A product is unavailable or its quantity exceeds stock.');
    if (!Number.isFinite(product.price) || cents(product.price) < 100) invalid('This product is not available for payment.');
    return { id: product.id, title: product.title, image: product.image, price: cents(product.price) / 100, originalPrice: product.originalPrice, quantity: item.quantity, stock: product.stock };
  });
  const totalCents = items.reduce((sum, item) => sum + cents(item.price) * item.quantity, 0);
  if (!Number.isSafeInteger(totalCents) || totalCents > 100000000) invalid('This order exceeds the checkout limit.');
  return { items, subtotal: totalCents / 100, shipping: 0, total: totalCents / 100, currency: 'INR' };
}

function validateCheckout(body, catalog) {
  if (Object.keys(body).some(key => !['items', 'customer', 'address', 'idempotencyKey'].includes(key))) invalid('Checkout totals are calculated by the store.');
  if (!UUID.test(String(body.idempotencyKey || ''))) invalid('Refresh checkout and try again.');
  const quote = quoteItems(body.items, catalog);
  const customer = body.customer || {};
  const address = body.address || {};
  const normalizedCustomer = {
    name: text(customer.name, 'full name', 3, 100),
    phone: text(customer.phone, 'mobile number', 10, 10),
    email: text(customer.email, 'email address', 3, 100, true),
  };
  if (!/^[6-9]\d{9}$/.test(normalizedCustomer.phone)) invalid('Enter a valid 10-digit Indian mobile number.');
  if (normalizedCustomer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedCustomer.email)) invalid('Enter a valid email address.');
  const normalizedAddress = {
    line1: text(address.line1, 'house number and street', 5, 200),
    line2: text(address.line2, 'locality or landmark', 0, 200, true),
    city: text(address.city, 'city', 2, 80),
    state: text(address.state, 'state', 2, 80),
    pincode: text(address.pincode, 'pincode', 6, 6),
  };
  if (!/^[1-9]\d{5}$/.test(normalizedAddress.pincode)) invalid('Enter a valid 6-digit pincode.');
  return { ...quote, customer: normalizedCustomer, address: normalizedAddress };
}

export function verifyWebhook(raw, timestamp, signature, secret) {
  if (!secret || typeof timestamp !== 'string' || !/^\d{10,20}$/.test(timestamp) || typeof signature !== 'string') return false;
  const expected = createHmac('sha256', secret).update(timestamp).update(raw).digest('base64');
  return equal(expected, signature);
}

export function createCheckoutHandler({ env = process.env, fetchImpl = fetch, catalog: providedCatalog, store: providedStore, now = () => new Date() } = {}) {
  let catalogPromise;
  let store;
  let storeInitialized = false;
  let storageConfigurationInvalid = false;
  const quoteRates = new Map();
  const getCatalog = () => providedCatalog ? Promise.resolve(providedCatalog) : (catalogPromise ||= readFile(new URL('../src/reference.csv', import.meta.url), 'utf8').then(parseCatalog));
  function getStore() {
    if (providedStore) return providedStore;
    if (!storeInitialized) {
      storeInitialized = true;
      try { store = makeOrderStore(env, fetchImpl); }
      catch { storageConfigurationInvalid = true; store = null; }
    }
    return store;
  }
  function allowQuote(key) {
    const timestamp = now().getTime();
    const entry = quoteRates.get(key);
    if (entry && entry.expires > timestamp) return ++entry.count <= 90;
    if (quoteRates.size >= 2048) {
      for (const [name, item] of quoteRates) if (item.expires <= timestamp) quoteRates.delete(name);
      if (quoteRates.size >= 2048) quoteRates.delete(quoteRates.keys().next().value);
    }
    quoteRates.set(key, { count: 1, expires: timestamp + 60000 });
    return true;
  }
  function configuration() {
    const mode = env.CASHFREE_ENV || 'sandbox';
    const secretEnvironment = /(?:^|_)ma_(test|prod)_/i.exec(env.CASHFREE_SECRET_KEY || '')?.[1]?.toLowerCase();
    const secretModeMismatch = secretEnvironment && ((mode === 'sandbox' && secretEnvironment === 'prod') || (mode === 'production' && secretEnvironment === 'test'));
    const testAppInProduction = mode === 'production' && /^TEST/i.test(env.CASHFREE_APP_ID || '');
    let message = '';
    let setupCode;
    if (!['sandbox', 'production'].includes(mode)) { message = 'The payment environment is not configured correctly.'; setupCode = 'PAYMENT_ENVIRONMENT_INVALID'; }
    else if (!env.CASHFREE_APP_ID || !env.CASHFREE_SECRET_KEY) { message = 'Online payments are being set up. Please try again later.'; setupCode = 'CASHFREE_KEYS_MISSING'; }
    else if (secretModeMismatch || testAppInProduction) { message = 'Cashfree environment and API keys do not match. Set CASHFREE_ENV, App ID, and Secret Key from the same Sandbox or Production environment.'; setupCode = 'CASHFREE_ENVIRONMENT_MISMATCH'; }
    else if (!originFor(env)) { message = 'The checkout website URL needs to be configured.'; setupCode = 'CHECKOUT_URL_INVALID'; }
    else if (!getStore()) { message = 'Secure order storage needs to be configured.'; setupCode = storageConfigurationInvalid ? 'ORDER_STORAGE_INVALID' : 'ORDER_STORAGE_MISSING'; }
    return { enabled: !message, mode, ...(message ? { message, setupCode } : {}), currency: 'INR', shippingAmount: 0 };
  }
  async function cashfree(pathname, options = {}) {
    const config = configuration();
    if (!config.enabled) unavailable(config.message);
    const base = config.mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
    let response;
    try {
      response = await fetchImpl(base + pathname, {
        ...options,
        headers: { 'Content-Type': 'application/json', 'x-client-id': env.CASHFREE_APP_ID, 'x-client-secret': env.CASHFREE_SECRET_KEY, 'x-api-version': env.CASHFREE_API_VERSION || '2026-01-01', ...options.headers },
        signal: AbortSignal.timeout(15000),
      });
    } catch { throw new HttpError(502, 'PAYMENT_SERVICE_UNAVAILABLE', 'Cashfree is taking longer than expected. Please retry this order.'); }
    if (!response.ok) {
      const status = response.status;
      const requestId = response.headers?.get?.('x-request-id') || response.headers?.get?.('x-cf-request-id') || undefined;
      console.error('Cashfree request rejected', { status, requestId });
      if (status === 401 || status === 403) {
        throw new HttpError(502, 'CASHFREE_CREDENTIALS_REJECTED', 'Cashfree rejected the server credentials. Use an App ID and Secret Key from the same Cashfree environment (Sandbox or Production). No payment was started.');
      }
      throw new HttpError(502, 'PAYMENT_SERVICE_ERROR', `Cashfree rejected this request (HTTP ${status}). Check the Cashfree server configuration and try again.`);
    }
    try { return await response.json(); } catch { throw new HttpError(502, 'PAYMENT_SERVICE_ERROR', 'Cashfree returned an invalid response. Please try again.'); }
  }
  const orderKey = id => 'order:' + id;
  async function lock(id, callback) {
    const key = 'lock:' + id;
    const token = randomUUID();
    if (!(await getStore().set(key, token, { nx: true, ttl: 60 }))) throw new HttpError(409, 'ORDER_IN_PROGRESS', 'This order is already being processed. Please try again shortly.');
    try { return await callback(); } finally { await getStore().release(key, token); }
  }
  function sessionResponse(order) {
    return { orderId: order.orderId, paymentSessionId: order.paymentSessionId, orderToken: order.orderToken, mode: order.mode, total: order.total, currency: order.currency };
  }
  async function createOrder(body, checkoutOrigin) {
    const config = configuration();
    if (!config.enabled) unavailable(config.message);
    const checkout = validateCheckout(body, await getCatalog());
    // An order ID is public after redirect; it must not reveal the retry key.
    const orderId = 'vd_' + hash(`${config.mode}:${body.idempotencyKey.toLowerCase()}`).slice(0, 32);
    const fingerprint = hash(JSON.stringify({ ...checkout, checkoutOrigin }));
    return lock(orderId, async () => {
      let order = await getStore().get(orderKey(orderId));
      if (order && order.mode !== config.mode) throw new HttpError(409, 'PAYMENT_MODE_CHANGED', 'The payment environment changed. Start a new checkout.');
      if (order && order.fingerprint !== fingerprint) throw new HttpError(409, 'ORDER_DETAILS_CHANGED', 'The order details changed. Start a new checkout attempt.');
      if (order?.paymentSessionId) return sessionResponse(order);
      if (!order) {
        order = { ...checkout, checkoutOrigin, orderId, orderToken: randomBytes(32).toString('hex'), fingerprint, mode: config.mode, status: 'PENDING', createdAt: now().toISOString() };
        // Save delivery details before any request can create a payable order.
        if (!(await getStore().set(orderKey(orderId), order, { nx: true }))) throw new HttpError(409, 'ORDER_IN_PROGRESS', 'This order is already being processed. Please retry shortly.');
      }
      const appUrl = order.checkoutOrigin || originFor(env);
      const customerDetails = { customer_id: 'c' + body.idempotencyKey.replaceAll('-', ''), customer_name: order.customer.name, customer_phone: order.customer.phone, ...(order.customer.email ? { customer_email: order.customer.email } : {}) };
      const orderMeta = { return_url: `${appUrl}/payment-status?order_id=${orderId}` };
      if (appUrl.startsWith('https://')) orderMeta.notify_url = `${appUrl}/api/checkout/webhook`;
      const result = await cashfree('/orders', {
        method: 'POST',
        headers: { 'x-idempotency-key': body.idempotencyKey },
        body: JSON.stringify({
          order_id: orderId, order_amount: order.total, order_currency: order.currency,
          customer_details: customerDetails, order_meta: orderMeta,
          order_note: `Store order ${orderId}`,
          cart_details: {
            ...(order.shipping > 0 ? { shipping_charge: order.shipping } : {}),
            customer_shipping_address: { full_name: order.customer.name, country: 'India', city: order.address.city, state: order.address.state, pincode: order.address.pincode, address_1: order.address.line1, address_2: order.address.line2 },
            cart_items: order.items.map(item => ({ item_id: item.id, item_name: item.title.slice(0, 100), item_discounted_unit_price: item.price, item_currency: 'INR', item_quantity: item.quantity })),
          },
        }),
      });
      if (result.order_id !== orderId || typeof result.payment_session_id !== 'string' || !result.payment_session_id || cents(result.order_amount) !== cents(order.total) || result.order_currency !== order.currency) throw new HttpError(502, 'PAYMENT_SERVICE_ERROR', 'Cashfree returned different order details. No payment was started.');
      order = { ...order, paymentSessionId: result.payment_session_id, status: result.order_status === 'PAID' ? 'PENDING' : (result.order_status || 'ACTIVE'), updatedAt: now().toISOString() };
      await getStore().set(orderKey(orderId), order);
      return sessionResponse(order);
    });
  }
  async function refreshOrder(order) {
    if (order.status === 'PAID') return order;
    const result = await cashfree('/orders/' + encodeURIComponent(order.orderId));
    if (result.order_id !== order.orderId || cents(result.order_amount) !== cents(order.total) || result.order_currency !== order.currency) throw new HttpError(502, 'PAYMENT_VERIFICATION_FAILED', 'The payment details could not be verified. Please contact the store with your order ID.');
    const allowedStatuses = ['ACTIVE', 'PAID', 'EXPIRED', 'TERMINATED', 'TERMINATION_REQUESTED'];
    const nextStatus = allowedStatuses.includes(result.order_status) ? result.order_status : 'PENDING';
    const next = { ...order, status: nextStatus, updatedAt: now().toISOString(), ...(nextStatus === 'PAID' ? { paidAt: now().toISOString() } : {}) };
    await getStore().set(orderKey(order.orderId), next);
    return next;
  }
  async function orderStatus(body) {
    if (!ID.test(String(body.orderId || '')) || !/^[0-9a-f]{64}$/.test(String(body.orderToken || ''))) throw new HttpError(404, 'ORDER_NOT_FOUND', 'This order could not be found in this browser.');
    const config = configuration();
    if (!config.enabled) unavailable(config.message);
    return lock(body.orderId, async () => {
      const stored = await getStore().get(orderKey(body.orderId));
      if (!stored || stored.mode !== config.mode || !equal(stored.orderToken, body.orderToken)) throw new HttpError(404, 'ORDER_NOT_FOUND', 'This order could not be found in this browser.');
      const order = await refreshOrder(stored);
      return { orderId: order.orderId, status: order.status, amount: order.total, currency: order.currency, items: order.items };
    });
  }
  async function webhook(req, raw) {
    if (!verifyWebhook(raw, req.headers['x-webhook-timestamp'], req.headers['x-webhook-signature'], env.CASHFREE_SECRET_KEY)) throw new HttpError(401, 'INVALID_SIGNATURE', 'Invalid webhook signature.');
    const event = jsonBody(raw);
    const orderId = event.data?.order?.order_id;
    if (!ID.test(String(orderId || ''))) invalid('Webhook order ID is invalid.');
    const config = configuration();
    if (!config.enabled) unavailable(config.message);
    return lock(orderId, async () => {
      const stored = await getStore().get(orderKey(orderId));
      // Unrelated Cashfree orders do not belong to this storefront.
      if (!stored || stored.mode !== config.mode) return { received: true };
      const paymentId = event.data?.payment?.cf_payment_id;
      const eventKey = paymentId ? hash(`${paymentId}:${event.type || ''}:${event.data?.payment?.payment_status || ''}`) : hash(raw);
      if (stored.webhookEvents?.includes(eventKey)) return { received: true };
      const order = await refreshOrder(stored);
      if ((event.type === 'PAYMENT_SUCCESS_WEBHOOK' || event.data?.payment?.payment_status === 'SUCCESS') && order.status !== 'PAID') throw new HttpError(503, 'PAYMENT_CONFIRMATION_PENDING', 'Payment confirmation is still pending. Retry this webhook.');
      await getStore().set(orderKey(orderId), { ...order, webhookEvents: [...(order.webhookEvents || []).slice(-19), eventKey] });
      return { received: true };
    });
  }
  function send(res, status, body) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(JSON.stringify(body));
  }
  return async function handler(req, res) {
    try {
      const pathname = new URL(req.url, 'http://checkout.local').pathname.replace(/^\/api\/checkout/, '').replace(/\/$/, '') || '/';
      if (pathname === '/config') {
        if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Use GET for checkout configuration.'); }
        return send(res, 200, configuration());
      }
      if (!['/quote', '/orders', '/status', '/webhook'].includes(pathname)) throw new HttpError(404, 'NOT_FOUND', 'Checkout endpoint not found.');
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Use POST for this checkout endpoint.'); }
      let checkoutOrigin;
      if (pathname !== '/webhook') {
        checkoutOrigin = checkOrigin(req, env, pathname === '/quote');
        const ip = env.VERCEL ? (req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown') : (req.socket?.remoteAddress || 'local');
        const key = hash(String(ip)) + ':' + pathname;
        // Public catalog quotes must remain available while private order
        // storage is being configured or is temporarily unreachable.
        let allowed;
        if (pathname === '/quote') allowed = allowQuote(key);
        else {
          const storage = getStore();
          allowed = storage ? await storage.limit(key, pathname === '/orders' ? 10 : 90, 60) : true;
        }
        if (!allowed) { res.setHeader('Retry-After', '60'); throw new HttpError(429, 'TOO_MANY_REQUESTS', 'Please wait a moment before trying again.'); }
      }
      const raw = await readBody(req);
      if (pathname === '/webhook') return send(res, 200, await webhook(req, raw));
      const body = jsonBody(raw);
      if (pathname === '/quote') return send(res, 200, quoteItems(body.items, await getCatalog()));
      if (pathname === '/orders') return send(res, 200, await createOrder(body, checkoutOrigin));
      return send(res, 200, await orderStatus(body));
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: { code: error.code, message: error.message } });
      return send(res, 503, { error: { code: 'CHECKOUT_UNAVAILABLE', message: 'Checkout is temporarily unavailable. Please try again shortly.' } });
    }
  };
}

export const handler = createCheckoutHandler();
export default handler;
