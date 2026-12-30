import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createCheckoutHandler } from './server/checkout-api.js';

export default defineConfig(({ mode }) => {
  const environment = { ...process.env, ...loadEnv(mode, process.cwd(), '') };
  let allowedHosts = [];
  try {
    const appUrl = new URL(environment.APP_URL?.trim());
    if (appUrl.protocol === 'https:' && !appUrl.username && !appUrl.password && appUrl.pathname === '/' && !appUrl.search && !appUrl.hash && !appUrl.hostname.startsWith('.') && !appUrl.hostname.includes('*')) allowedHosts = [appUrl.hostname];
  } catch { /* Invalid APP_URL is reported by the checkout configuration. */ }
  const handler = createCheckoutHandler({ env: environment });
  const mountCheckout = server => {
    server.middlewares.use((request, response, next) => {
      let pathname;
      try { pathname = decodeURIComponent(new URL(request.url, 'http://vite.local').pathname).replaceAll('\\', '/'); }
      catch { response.statusCode = 400; response.end('Invalid request.'); return; }
      if (/(?:^|\/)\.(?:data|checks)(?:\/|$)/i.test(pathname)) {
        response.statusCode = 403;
        response.setHeader('Cache-Control', 'no-store');
        response.end('Forbidden');
        return;
      }
      if (request.url?.startsWith('/api/checkout/')) {
        Promise.resolve(handler(request, response)).catch(() => {
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader('Content-Type', 'application/json');
            response.end(JSON.stringify({ error: { code: 'SERVER_ERROR', message: 'Checkout is temporarily unavailable.' } }));
          }
        });
      } else next();
    });
  };

  return {
    server: { allowedHosts },
    preview: { allowedHosts },
    plugins: [react(), tailwindcss(), {
      name: 'checkout-api',
      configResolved(config) {
        config.server.fs.deny.push('**/.data/**', '**/.checks/**');
      },
      configureServer: mountCheckout,
      configurePreviewServer: mountCheckout,
    }],
  };
});
