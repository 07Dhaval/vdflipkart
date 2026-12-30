import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { loadEnv } from 'vite';
import { createCheckoutHandler } from '../server/checkout-api.js';

const usage = 'Usage: npm run check:payments -- [--file .env.vercel] [--vercel]';
const fixes = {
  PAYMENT_ENVIRONMENT_INVALID: 'Set CASHFREE_ENV to sandbox or production.',
  CASHFREE_KEYS_MISSING: 'Set CASHFREE_APP_ID and CASHFREE_SECRET_KEY from Cashfree Dashboard > Payment Gateway > Developers > API Keys.',
  CASHFREE_ENVIRONMENT_MISMATCH: 'Use an App ID and Secret Key from the same environment as CASHFREE_ENV. Production keys require production mode.',
  CHECKOUT_URL_INVALID: 'Set APP_URL to the exact public HTTPS store origin for live payments. Local HTTP URLs are supported only for sandbox development.',
  ORDER_STORAGE_MISSING: 'Set both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or both KV_REST_API_URL and KV_REST_API_TOKEN.',
  ORDER_STORAGE_INVALID: 'Use a valid HTTPS Redis REST URL without a username or password, paired with its read/write REST token.',
};

async function main() {
  let file;
  let vercel = false;
  const args = process.argv.slice(2);
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage);
    return;
  }
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--file' && !file && args[index + 1] && !args[index + 1].startsWith('-')) file = args[++index];
    else if (args[index] === '--vercel' && !vercel) vercel = true;
    else {
      console.error(usage);
      process.exitCode = 2;
      return;
    }
  }

  let env;
  try {
    // An explicit file is checked in isolation so inherited server credentials
    // cannot make an incomplete Vercel configuration appear ready.
    env = file ? parseEnv(await readFile(file, 'utf8')) : { ...process.env, ...loadEnv('development', process.cwd(), '') };
  } catch {
    console.error(file ? 'Cannot read the environment file. Check the --file path and contents.' : 'Cannot load the local environment configuration.');
    process.exitCode = 2;
    return;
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
  console.log(`Cashfree mode: ${mode}`);
  console.log(`Payment configuration: ${config?.enabled ? 'ready' : 'blocked'}`);
  if (!config?.enabled) {
    const code = Object.hasOwn(fixes, config?.setupCode || '') ? config.setupCode : null;
    console.log(code ? `${code}: ${config.message}` : 'Checkout configuration could not be validated.');
    if (code) console.log(`Fix: ${fixes[code]}`);
    const storageRequired = Boolean(env.VERCEL || env.NODE_ENV === 'production' || env.CASHFREE_ENV === 'production');
    const storagePresent = Boolean((env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) || (env.KV_REST_API_URL && env.KV_REST_API_TOKEN));
    if (storageRequired && !storagePresent && code !== 'ORDER_STORAGE_MISSING') console.log(`Also required: ${fixes.ORDER_STORAGE_MISSING}`);
    process.exitCode = 1;
  }
  console.log('This check makes no network requests. Cashfree authentication and Redis connectivity still need verification.');
}

main().catch(() => {
  console.error('Payment configuration check failed. Verify the server environment settings.');
  process.exitCode = 2;
});
