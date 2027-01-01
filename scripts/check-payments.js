import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';
import { loadEnv } from 'vite';
import { createCheckoutHandler } from '../server/checkout-api.js';

const usage = 'Usage: npm run check:payments -- [--file .env.vercel] [--vercel] [--verify-credentials]';
const credentialSetupCodes = new Set(['PAYMENT_ENVIRONMENT_INVALID', 'CASHFREE_KEYS_MISSING', 'CASHFREE_ENVIRONMENT_MISMATCH']);
const fixes = {
  PAYMENT_ENVIRONMENT_INVALID: 'Set CASHFREE_ENV to sandbox or production.',
  CASHFREE_KEYS_MISSING: 'Set CASHFREE_APP_ID and CASHFREE_SECRET_KEY from Cashfree Dashboard > Payment Gateway > Developers > API Keys.',
  CASHFREE_ENVIRONMENT_MISMATCH: 'Use an App ID and Secret Key from the same environment as CASHFREE_ENV. Production keys require production mode.',
  CHECKOUT_URL_INVALID: 'Set APP_URL to the exact public HTTPS store origin for live payments. Local HTTP URLs are supported only for sandbox development.',
  ORDER_STORAGE_MISSING: 'Set both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or both KV_REST_API_URL and KV_REST_API_TOKEN.',
  ORDER_STORAGE_INVALID: 'Use a valid HTTPS Redis REST URL without a username or password, paired with its read/write REST token.',
};

async function loadEnvironment(file) {
  // An explicit file is checked in isolation so inherited server credentials
  // cannot make an incomplete Vercel configuration appear ready.
  return file ? parseEnv(await readFile(file, 'utf8')) : { ...process.env, ...loadEnv('development', process.cwd(), '') };
}

async function verifyCredentials(env, mode, fetchImpl) {
  const base = mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
  let response;
  try {
    // Query an unused reference: this authenticates without creating an order.
    response = await fetchImpl(`${base}/orders/vd_probe_${randomUUID().replaceAll('-', '')}`, {
      method: 'GET',
      redirect: 'error',
      headers: { 'x-client-id': env.CASHFREE_APP_ID, 'x-client-secret': env.CASHFREE_SECRET_KEY, 'x-api-version': env.CASHFREE_API_VERSION || '2026-01-01' },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 404) {
      const body = await response.json();
      if (body?.code === 'order_not_found') return { verified: true, message: 'Cashfree credentials: verified (authenticated order lookup; no order or payment created).' };
    } else {
      await response.body?.cancel();
      if (response.status === 401) return { verified: false, message: 'Cashfree credentials: rejected. Replace the server App ID and Secret Key with a matching pair for the selected environment.' };
      if (response.status === 403) return { verified: false, message: 'Cashfree credentials: access denied. Check the merchant account API permissions and the credentials for the selected environment.' };
    }
  } catch {
    return { verified: false, message: 'Cashfree credentials: not verified. The request failed, timed out, was redirected, or returned an invalid response.' };
  }
  return { verified: false, message: 'Cashfree credentials: not verified. The provider returned an unexpected response.' };
}

export async function runPaymentChecks(args = process.argv.slice(2), { fetchImpl = fetch, readEnvironment = loadEnvironment, log = console.log, error = console.error } = {}) {
  let file;
  let vercel = false;
  let verify = false;
  let exitCode = 0;
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    log(usage);
    return 0;
  }
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--file' && !file && args[index + 1] && !args[index + 1].startsWith('-')) file = args[++index];
    else if (args[index] === '--vercel' && !vercel) vercel = true;
    else if (args[index] === '--verify-credentials' && !verify) verify = true;
    else {
      error(usage);
      return 2;
    }
  }

  let env;
  try {
    env = { ...await readEnvironment(file) };
  } catch {
    error(file ? 'Cannot read the environment file. Check the --file path and contents.' : 'Cannot load the local environment configuration.');
    return 2;
  }
  if (vercel) env.VERCEL = '1';

  const handler = createCheckoutHandler({
    env,
    fetchImpl: async () => { throw new Error('Network requests are disabled in this configuration check.'); },
  });
  let config;
  await handler({ url: '/api/checkout/config', method: 'GET', headers: {} }, {
    setHeader() {},
    end(body) { config = JSON.parse(body); },
  });

  const mode = ['sandbox', 'production'].includes(config?.mode) ? config.mode : '(invalid)';
  log(`Cashfree mode: ${mode}`);
  log(`Payment configuration: ${config?.enabled ? 'ready' : 'blocked'}`);
  if (!config?.enabled) {
    const code = Object.hasOwn(fixes, config?.setupCode || '') ? config.setupCode : null;
    log(code ? `${code}: ${config.message}` : 'Checkout configuration could not be validated.');
    if (code) log(`Fix: ${fixes[code]}`);
    const storageRequired = Boolean(env.VERCEL || env.NODE_ENV === 'production' || env.CASHFREE_ENV === 'production');
    const storagePresent = Boolean((env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) || (env.KV_REST_API_URL && env.KV_REST_API_TOKEN));
    if (storageRequired && !storagePresent && code !== 'ORDER_STORAGE_MISSING') log(`Also required: ${fixes.ORDER_STORAGE_MISSING}`);
    exitCode = 1;
  }
  if (!verify) {
    log('This check makes no network requests. Use --verify-credentials to check Cashfree authentication; Redis connectivity still needs verification.');
  } else if (credentialSetupCodes.has(config?.setupCode) || mode === '(invalid)') {
    log('Cashfree credentials: not checked. Fix the credential configuration above before verifying authentication.');
  } else {
    const result = await verifyCredentials(env, mode, fetchImpl);
    log(result.message);
    log('This check does not verify Redis connectivity, domain approval, or payment completion.');
    if (!result.verified) exitCode = 1;
  }
  return exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPaymentChecks().then(code => { process.exitCode = code; }).catch(() => {
    console.error('Payment configuration check failed. Verify the server environment settings.');
    process.exitCode = 2;
  });
}
