# Cashfree payment setup

The storefront uses a server-created Cashfree order and Cashfree's hosted checkout. Buy Now checks out the selected product; cart checkout uses the cart. The server calculates prices from `src/reference.csv`, saves the delivery order, and verifies payment before showing a paid confirmation. Browser-local catalog edits cannot change the amount charged.

## Run locally

1. Copy `.env.example` to `.env`.
2. In the Cashfree merchant dashboard, switch to **Sandbox** and create an App ID and Secret Key.
3. Set `CASHFREE_APP_ID` and `CASHFREE_SECRET_KEY` in `.env`. Keep `CASHFREE_ENV=sandbox` and `APP_URL=http://localhost:5173`.
4. Run `npm install`, then `npm run dev`. Restart Vite after changing environment settings.
5. Open the printed URL, choose a product, press **Buy Now**, enter test delivery details, review the order, and proceed to Cashfree.

Never put credentials in `src/`, browser storage, a `VITE_` variable, Git, or a chat message. `.env` is ignored by Git. Sandbox and production keys must match the selected mode.

Local sandbox orders are stored in the ignored `.data/orders` directory. This local store is for development. Production and Vercel require durable Redis storage.

## Configure Vercel / production

The repository contains a Vercel API function at `api/checkout.js`. The SPA rewrite leaves `/api/` requests available to the function. Configure these server environment variables in the hosting dashboard:

| Variable | Value |
| --- | --- |
| `CASHFREE_ENV` | `sandbox` for testing, `production` for live payments |
| `CASHFREE_APP_ID` | App ID for the selected mode |
| `CASHFREE_SECRET_KEY` | Secret Key for the selected mode |
| `CASHFREE_API_VERSION` | `2026-01-01` |
| `APP_URL` | Your exact public HTTPS origin, for example `https://shop.example.com` |
| `UPSTASH_REDIS_REST_URL` | Private Upstash Redis REST endpoint |
| `UPSTASH_REDIS_REST_TOKEN` | Private read/write REST token for that database |

Use a private database with access limited to your application and merchant operators. Order records include delivery details needed to process the purchase. No customer address, email, or phone number is persisted in browser storage.

Cashfree requires a merchant account and domain whitelisting for hosted checkout. Complete the account's live activation and whitelist your production domain before enabling live payments. Set the live keys, `CASHFREE_ENV=production`, and correct HTTPS `APP_URL`, then redeploy. See [Cashfree hosted checkout prerequisites](https://www.cashfree.com/docs/payments/online/web/redirect).

## Webhooks and payment confirmation

Configure the Cashfree payment webhook URL as:

```text
https://YOUR-DOMAIN/api/checkout/webhook
```

Select payment success, failure, and user-dropped events in the merchant dashboard where available. The handler verifies Cashfree's signature against the raw request body, saves payment events durably, and verifies the order using Cashfree's server API. Repeated notifications must not trigger a second paid transition. See [Cashfree webhook configuration](https://www.cashfree.com/docs/payments/online/webhooks/configure) and [signature verification](https://www.cashfree.com/docs/payments/online/webhooks/signature-verification).

The browser return URL is `/payment-status?order_id=...`. A redirect alone does not confirm payment. Only an order verified as `PAID`, with the saved amount and currency matched, is shown as paid. Pending, failed, expired, and cancelled attempts do not clear the cart. The payment status page uses a private per-order token saved in the same browser tab's session storage; it does not expose customer details.

## Checkout API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/checkout/config` | Check payment availability and mode |
| POST | `/api/checkout/quote` | Validate products and get server prices |
| POST | `/api/checkout/orders` | Save the delivery order and create the Cashfree session |
| POST | `/api/checkout/status` | Verify order status using the private order token |
| POST | `/api/checkout/webhook` | Receive signed Cashfree notifications |

Cashfree order creation uses a stable idempotency key for retries. API credentials stay server-side. The current API version is documented in [Cashfree's latest Payment Gateway API reference](https://www.cashfree.com/docs/api-reference/payments/latest/overview).

## Verification and operating scope

Run `npm test` and `npm run build`. Automated provider tests use mocks and do not initiate real payments. Before launch, complete a sandbox checkout on your configured domain and verify both the browser return and webhook delivery in your own account.

The existing `/admin` editor remains browser-local; it does not publish product or price changes to the payment server. Edit and deploy `src/reference.csv` to change authoritative products and prices. This integration records payment and delivery orders; warehouse stock reservation, courier fulfilment, automated refunds, and a merchant order-management dashboard are separate services.
