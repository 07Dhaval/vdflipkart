# VD Store — Editable React Storefront

An original mobile-first e-commerce demo with a distinct blue, white and yellow design, inspired by the **shopping flow** discussed in the audit, not a replica of a third-party store or its branding.

## Start on Windows / VS Code

1. Extract the ZIP.
2. Open the vdflipkart folder in VS Code.
3. Open Terminal (Ctrl + `).
4. Run `npm install`.
5. Run `npm run dev`.
6. Open the local URL printed by Vite (usually http://localhost:5173).

To create a production build, run `npm run build`. For local production preview, run `npm run preview`. A Vercel SPA rewrite is included. Do not deploy as a real checkout without a secure server.

## Change photos and all product details

### Option 1 — In your browser
- Click **Edit store** at the top (or open `/admin`).
- Add, edit and delete products. Change titles, category, selling price, original price, stock, description, specifications and photo.
- Upload a JPG/PNG/WebP/GIF (under 1 MB per file) or use an allowed image URL. Each product supports its main image and two optional gallery photos; gallery controls appear once extra images are supplied.
- Under **Branding & banner**, change store name, tagline, logo, all three slideshow banner images and copy and optional sale end date. Only set a sale end date if it is genuinely meaningful.
- The dashboard is a **local demo**, not a password-protected production admin. Edits persist in the current browser using localStorage and aren't synchronized between devices. Export JSON / Import JSON is provided for portability. Browser storage is limited; for many or larger images use local project files or a proper image CDN.
- Reset restores the original sample catalog and branding in this browser. 
- To edit project-wide defaults for all future users, use Option 2.

### Option 2 — In source code
- `src/catalog.js`: default 50 default product records, slideshow text and branding. Change sample prices, stock, specs, descriptions.
- `public/images/`: the 50 original AI-generated illustrative product pictures. Add new photos here. Reference them as `/images/my-photo.webp` in the catalog.
- `src/styles.css`: brand colours, desktop and mobile layouts. Change CSS variables in `:root`.
- `src/App.jsx`: storefront, category showcase, product page including optional multi-image gallery, cart, checkout preview.
- `src/Admin.jsx`: local dashboard and backup import/export.

If you change the source defaults after making dashboard edits, reset the old local data from the dashboard or use a fresh browser profile to see the new defaults.

## Routes

- `/` — Home, decorative category showcase and three-slide photo banner, scrolling catalog.
- `/products/:id` — Product detail, specifications and recommended products carousel.
- `/cart` — Add, change quantity, remove and calculate subtotal.
- `/checkout` — Demo checkout only, no personal details or payments.
- `/admin` — Local editable catalog / branding dashboard.

Search preview takes text but intentionally does not filter. Category tiles, slide promo content and offer countdown are non-interactive. The slideshow arrows, dots, and play/pause controls work. It automatically advances every five seconds, pausing on hover/focus; reduced-motion preference disables autoplay by default. All product cards, cart controls, navigation, recommended carousel, add-to-cart and buy-now are interactive. Product names, prices and inventory are sample values; generated photos are illustrative. No fake ratings are included. No original marketplace images, logos, or assets are copied.

## Production checklist

The project is a frontend-only demo, without a database, login, authenticated admin, real orders or payment gateway. Before launching a real shop, use your own authorized product photos, verified stock and prices, a Node/Express API and database, server-side validation, authentication, secure address handling, and your own verified payment provider. Add actual merchant policies and delivery information. Never collect sensitive customer data via localStorage.

## Slideshow assets

By default the three hero slides showcase original photos from the local catalog. Replace them separately in Edit store > Branding & banner, or set banner, slide2Image and slide3Image to your own /images/ paths in src/catalog.js. The recommended product carousel also uses local catalog images.

## Stack

React, React Router, Vite, Tailwind CSS v4, Lucide icons and responsive custom CSS.

## Blue and yellow edition

The header uses a custom VD Store monogram in cobalt, white and yellow. Change the brand via the dashboard or edit the CSS variables in src/styles.css. Existing browser-saved custom branding is preserved. If you see the old default name, use the dashboard to rename it (or reset, which restores all sample data).

## Compact mobile storefront edition

Storefront pages are capped at 480px and centered on desktop screens; on phones they fill the viewport. The dashboard remains wide for convenient product editing. The category strip uses local catalog product thumbnails and remains intentionally non-interactive. Two-column product cards, the editable three-slide hero and the fixed bottom action bar on product pages are available. Brand, imagery, copy and product records remain an independent VD Store demo; no third-party storefront artwork or logo is included.
