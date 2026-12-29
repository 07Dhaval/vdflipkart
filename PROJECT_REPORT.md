# Storefront Project Report

## 1. Project summary

This project is a mobile-first shopping storefront with a Flipkart-style layout. It is a client-side demo: browsing, product details, cart, and the checkout preview run in the browser; it is not connected to a real order or payment service.

## 2. Technologies used

- **React 19** and **React DOM** for the UI.
- **React Router 7** for client-side page routes.
- **Vite 6** for local development and production builds.
- **Lucide React** for interface icons.
- **JavaScript and JSX** for application behavior and components.
- **Custom CSS** in `src/styles.css` for the storefront design and responsive layout.
- **Tailwind CSS 4** is listed as a development dependency; the current storefront styling is primarily custom CSS.
- **CSV and WebP assets** for the product catalog and category artwork.
- **Browser localStorage** for the catalog, store settings, cart, countdown deadlines, and user-submitted reviews.

## 3. Main features

- Storefront is capped at **480px wide on desktop** and fills the available width on smaller screens.
- Product cards use a **two-column grid** and follow the order in `src/reference.csv`.
- Catalog contains **50 product records**, with names, prices, descriptions, specifications, and up to five image URLs per product.
- Home page has 15 category tiles, locally stored in `public/category-icons/`.
- The homepage sale banner uses an original purple festive-stage design, decorative lights, local product imagery, a sale callout, and a bank-offer strip.
- Product detail pages show a multi-photo gallery with thumbnails and previous/next controls. Photos **auto-advance every 3 seconds** when there are multiple photos.
- “About this item” presents the product category and concise facts from its structured specifications.
- “Ratings & Reviews” accepts a 1–5 star rating and original user-written review for each product. The average, rating distribution, count, and review cards are calculated only from submissions saved in the current browser. No placeholder customer reviews or unverified-purchase claims are shown.
- The home “Deals of the Day” timer counts down from 30 minutes, displays in red, and restarts after expiry.
- Product detail “Offer ends in” and “If ordered within” use the same persistent 25-minute countdown, so both displays stay synchronized and restart together after expiry.
- Cart supports adding products, changing quantities, removing products, and showing a subtotal.
- Checkout is a **demo preview only**; it does not collect personal details or process payment.
- `/admin` provides browser-local catalog and store-setting editing, plus JSON import/export.

## 4. Routes

- `/` — storefront, categories, sale banner, and product grid.
- `/product-details/:id` and `/products/:id` — product detail and gallery.
- `/cart` — cart and subtotal.
- `/checkout` — checkout preview.
- `/admin` — local catalog and branding editor.

## 5. Important project files

- `src/App.jsx` — header, home page, timers, product cards/gallery, cart, checkout, and routes.
- `src/catalog.js` — CSV parsing, product defaults, category mapping, and store defaults.
- `src/reference.csv` — product catalog source and product image URLs.
- `src/store.js` — local persistence, currency/discount helpers, image validation, and catalog normalization.
- `src/Admin.jsx` — local catalog and store editor.
- `src/styles.css` — layout, colors, product grid, and responsive styling.
- `public/category-icons/` — 15 local category icon images.
- `package.json` — dependencies and development/build scripts.

## 6. Change history

The Git history records these main project changes, in chronological order:

1. `e4d9ea9` — created the offer storefront.
2. `cba77c6` — added the persistent 30-minute Deals countdown.
3. `a37b102` — loaded the complete 50-product catalog in reference order.
4. `73be400` — set the 480px desktop storefront width and two-column grid.
5. `77eb714` — moved the logo and adjusted the Explore Plus color.
6. `d9f8125` — refined header logo alignment and colors.
7. `41b4109` — further matched logo placement and header colors.
8. `cf38c9b` — made the Deals countdown red.
9. `cf01eda` — added the category artwork, removed duplicate category text, and added the persistent 25-minute product offer timer in red.
10. `d346034` — synchronized “If ordered within” with the product offer countdown.
11. `62cd044` — enabled automatic product-gallery image rotation every three seconds.
12. Current local changes — replaced fixed product rating/count claims with submitted-review summaries, added a review form and per-product local storage, based “About this item” on product facts/specifications, restyled the ratings/reviews section, and refreshed the homepage sale banner with original festive artwork styling.

## 7. Verification

- `npm run build` passed with the current working-tree changes.
- The production build reports a large JavaScript chunk (approximately 707 KB minified); this is a Vite size warning, not a build failure.
- Browser check confirmed that a product image changes automatically and that the active thumbnail follows it.
- Browser check confirmed that the two product countdown displays match and tick down together.
- A temporary review submission was checked in the browser; it updated the review summary and was removed after testing. The latest review-card layout has not been visually retested.
- Browser check confirmed the sale banner renders at 466 × 210 px at the 480px storefront layout and both local product images load.
- The current latest pushed commit is `d3027de` on `main`; subsequent local UI changes are not yet committed.

## 8. Run locally

```powershell
npm install
npm run dev
```

For a production build and local preview:

```powershell
npm run build
npm run preview
```

## 9. Demo limitations and pending local change

- There is no server, database, user authentication, real inventory synchronization, or payment gateway.
- Product and cart changes are stored in the current browser and are not shared across devices.
- Reviews are also local to the current browser and are not verified purchases or shared between visitors.
- Product photographs use URLs from the catalog; loading them requires network access.
- A logo-position adjustment in `src/styles.css` is present locally but is **not committed or pushed**; it was left untouched while the recent countdown and gallery changes were committed.
