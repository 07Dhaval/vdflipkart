# Storefront with Cashfree checkout

A React/Vite mobile storefront with product pages, a cart, delivery checkout, and server-side Cashfree payment integration. Store pages fill phones and are capped at 480px on desktop.

## Run

1. Run npm install.
2. Copy .env.example to .env and configure sandbox Cashfree credentials.
3. Run npm run dev and open the printed local URL.

Product browsing and checkout layout work without payment credentials. The final payment action remains unavailable until the server is configured. Vite serves the local checkout API; no separate development server is needed.

Read [CASHFREE_SETUP.md](./CASHFREE_SETUP.md) for sandbox keys, production hosting, durable order storage, domain whitelisting, and webhook setup. Keep keys in server environment variables.

## Purchase flow

- Buy Now opens checkout for the selected product.
- Cart checkout includes the cart's items and quantities.
- Enter delivery details, review the server-calculated price, and continue to Cashfree hosted checkout.
- Cashfree handles the payment methods available on your merchant account.
- The server verifies payment before showing a paid order. A failed or pending payment keeps the cart.

Delivery details are held in the checkout form and saved server-side when an order is created. Browser storage contains catalog settings, cart items, and private payment-status tokens; it does not store delivery details or payment credentials.

## Routes

| Route | Page |
| --- | --- |
| / | Product catalog and sale banner |
| /product-details/:id or /products/:id | Product gallery, details and supplied ratings image |
| /cart | Cart and quantities |
| /checkout | Delivery address, order summary and Cashfree payment |
| /payment-status | Server-verified payment result |
| /admin | Browser-local catalog and branding editor |

## Edit products and images

The shared product source is src/reference.csv. The payment server always uses this source to validate product IDs, stock limits, and prices. Browser-local edits in /admin remain local and cannot change the amount charged. Deploy source changes to publish them.

The current sale banner is stored in public/images/big-billion-days-banner.webp and the supplied ratings image is in public/images/product-ratings-reviews.png. Add other local files under public/images/ and reference them with /images/ paths.

## Main files

- src/App.jsx: storefront, product pages, cart and routes.
- src/Checkout.jsx and src/checkout.css: checkout steps and payment result.
- src/catalog-parser.js: shared catalog parsing for browser and server.
- server/checkout-api.js: pricing, order creation, status checks and signed webhooks.
- server/order-store.js: durable order storage.
- api/checkout.js: Vercel function.
- vite.config.js: local checkout API middleware.

## Checks

Run npm test for payment API tests and npm run build for the production bundle. npm run preview serves the production frontend with the local API configuration. Automated checks use provider mocks and do not charge money.

Run `npm run check:payments` to diagnose the local payment configuration, or `npm run check:payments -- --file .env.vercel --vercel` to check a prepared Vercel environment file. These checks run offline by default. Add `--verify-credentials` to authenticate with Cashfree using a read-only lookup for an unused order reference; this creates no order or payment and never prints credentials or provider responses. Authentication and checkout configuration are reported separately. See [the local / Vercel error fixes](./CASHFREE_SETUP.md#fix-the-reported-local--vercel-errors) for details, live-mode HTTPS, Redis, and redeployment requirements.

The stack uses React 19, React Router, Vite, Lucide icons, custom CSS and Node built-in APIs. Production order persistence requires a private Upstash Redis database. Payment setup does not add courier fulfilment, inventory reservation, refunds, or a merchant operations dashboard.
