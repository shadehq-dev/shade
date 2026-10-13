# Shop (the commerce plugin)

The shop lets a client sell physical products from their own site. Products and categories are ordinary content
that editors write and publish; visitors fill a cart, enter delivery details and pay on Mollie's hosted payment
page; the business sees the orders, ships, cancels or refunds them, and keeps the stock count up to date. It is a
plugin (`commerce`, shown as **Shop**) that an admin switches on in the Plugins screen (decision
[0011](../decisions/0011-switchable-plugins.md)). It builds on the [payments](payments.md) and [email](email.md)
foundation services (decision [0012](../decisions/0012-foundation-services.md)), so both must be set up first.

## What users can do

Editors and admins:

- Write **Products** and **Categories** in the admin's **Shop** group, like any collection, with drafts, versions
  and publishing ([collections](collections.md), [versions](versions.md)). Only published products can be sold.
- Give a product up to 50 **variants** (each with its own SKU, label, price, weight and "Track stock" switch) and up to
  12 images.
- Show products on any page with the **Product grid** block, and build the product pages from one page marked as
  the products' template ([pages](pages.md)).
- Place the **Cart and checkout** block and the **Order status** block on their own pages.
- See all orders, search and filter them, mark paid orders shipped, cancel unpaid ones and refund paid ones (in
  full or in part) on the **Orders** screen.
- Set how many of each tracked SKU are in stock on the **Stock** tab.

Admins also:

- Switch the shop on and off, and set its settings (shipping, reservation time, order page, notification
  addresses) on the Plugins screen.

Visitors:

- Add products to a cart (kept in their own browser), change quantities, see the total with shipping, enter name,
  email and delivery address, and pay through Mollie.
- Return to the order page and see whether their payment went through; get a confirmation email once paid.

AI users can read products and write product drafts through the generic collection tools; they cannot see orders.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| Products: read, create, update | `collections.commerce-products.read/create/update` | admin, editor, ai (drafts only, via MCP) |
| Products: publish, delete | `collections.commerce-products.publish/delete` | admin, editor |
| Categories: every verb | `collections.commerce-categories.*` | admin, editor (no AI access) |
| See orders and the Stock tab | `commerce.orders.read` | admin, editor |
| Mark shipped, cancel, refund | `commerce.orders.manage` | admin, editor |
| Set stock | `commerce.stock.manage` | admin, editor |
| Switch the plugin on/off, settings, export, uninstall | plugin management (see [plugins](../plugins.md)) | admin |
| Cart, stock signal, checkout, order status | none (public visitor routes, rate-limited) | visitors |

Admins get every registered action automatically. The grants are in `shade/plugins/commerce/plugin.ts`
(`permissions.grants`) and the collections' `access` in `shade/plugins/commerce/shared/collections.ts`.

## In the admin

- **Shop** group in the sidebar: **Products** and **Categories**, the standard collection list and entry editor.
  - Product fields: Title, Slug, Description (rich text), Category (relation), Images (repeater, max 12), Variants
    (repeater, 1–50: SKU, Label, Price (cents), Compare-at price (cents), Track stock), SEO (SEO title, Meta
    description). List columns: title, category, status, updated.
  - Category fields: Title, Slug, Description, Image.
- **Orders** (sidebar entry, route `/plugins/commerce/orders`, shown with `commerce.orders.read`). Two tabs:
  - **Orders**: a table (Order, Customer, Status, Total, Placed), newest first, 25 per page, a search box
    ("Number, name or email…") and a status filter (All, Pending, Paid, Shipped, Failed, Expired, Cancelled,
    Refunded). Each status is a coloured badge. Clicking a row opens the order in a side panel: a warning when the
    order is oversold, the customer's name, email (mailto link) and address, the lines, shipping, total and refunded
    amount, above them the status, when it was placed and paid, and the Mollie payment id (`tr_…`). With
    `commerce.orders.manage` it shows **Mark shipped** (paid orders; the customer gets a "shipped" email),
    **Cancel order** (pending orders), and for paid or shipped orders an amount field ("Amount to refund (euros)",
    empty = the rest), a reason ("Reason (optional, the customer sees it)", max 255) and **Refund**, which asks for
    confirmation ("…goes back to the customer through Mollie. This cannot be undone.").
  - The sidebar's **Orders** entry shows how many paid orders are not marked shipped yet (decision 12).
  - **Stock**: every tracked SKU of the published products, with its title, "N reserved" and an "In stock" number;
    a **Save** button appears once the number changes. Disabled without `commerce.stock.manage`.
- **Plugin settings** (Plugins screen, Shop):

  | Setting | Meaning | Default |
  | --- | --- | --- |
  | Shipping (cents) | Added to every order; 0 = free shipping (0–100,000) | 0 |
  | Charge the customer's country VAT (One-Stop-Shop) | VAT at the delivery country's rate for consumers abroad (decision 0029) | off |
  | Sell to businesses (reverse charge) | EU businesses abroad with a VAT number buy without VAT (decision 0029) | off |
  | Shipping per country | Countries with their own shipping, each a country from the shop's list and an amount in cents (up to 14) | none |
  | Shipping by weight | Weight bands, each "from (grams)" and an extra amount in cents; the heaviest band the parcel reaches is added to the shipping (up to 10) | none |
  | Free shipping from (cents) | Orders of at least this amount ship free; 0 = never (0–10,000,000) | 0 |
  | Hold stock while paying (minutes) | How long stock is reserved during payment (5–1440) | 30 |
  | Order page | Slug of the page with the Order status block | `bestelling` |
  | Email new orders to | Addresses (separated by commas, spaces or semicolons) that get a mail per paid order | none |

The screens are translated (English and Dutch, `shade/plugins/commerce/admin/locales`).

## On the website

Four blocks (`shade/plugins/commerce/shared/blocks.ts`, components in `shade/plugins/commerce/site/`). They style
themselves with theme variables only. Texts that are not block props are built in, in Dutch and English, chosen by
the page's language.

- **Product grid** (`commerce.product-grid`): a data block (decision
  [0013](../decisions/0013-data-sources-and-data-blocks.md), see [data sources](data-sources.md)) on the
  **Products** source (`commerce.products`). Editors choose the fields to show (default: image, title, price), 2–4
  per row, the button label (default "Add to cart"), the link label (default "View") and a text for no products.
  Source parameters: sort (newest, price low–high, price high–low, name A–Z), category, limit (1–100, default 12).
  The source gives each product its title, first image, a formatted price (the lowest variant price, with "from"/
  "vanaf" when variants differ), the compare-at price of the cheapest variant when it is higher (`compareAt`), its
  SKU when it has exactly one variant, its description and its page path. The product grid shows the compare-at
  price struck through before the price. Products
  with one variant get an add-to-cart button; others link to their page.
- **Add to cart** (`commerce.add-to-cart`): for the product template page; bind its `variants` to the product's
  variants. Shows the price, a variant choice when there are several, a quantity (1–99), a stock hint ("Only a few
  left", "Sold out", which disables the button) and the button. Props: button label, text after adding.
- **Cart and checkout** (`commerce.cart`): the cart at today's prices (lines the shop no longer sells are
  dropped), subtotal, shipping and total, quantity fields and remove buttons; then a delivery form (name, email,
  street, optional addition, postal code, city, country from the shop's list of 14 EU countries) and an optional terms
  checkbox. The pay button posts the checkout and sends the visitor to Mollie. Errors shown: items short on stock
  (with what is left), too many attempts, generic failure. Props: headline, empty text, button label, terms label.
- **Order status** (`commerce.order-status`): on the order page that Mollie returns to (`/<order page>?order=<id>`).
  Shows the order number and the paid, pending or failed text (all editable); a refunded or cancelled order says so
  ("Deze bestelling is terugbetaald." / "This order has been refunded.", "…geannuleerd." / "…cancelled."). While
  pending it asks again every 1.5 seconds, up to 20 times. When paid (or shipped) it empties the cart. Mollie
  returns customers to the order page in the language they ordered in (`/en/<order page>` for English).

Product pages: products have `itemPages: true`, so every published product gets its own page built from the page
marked as the products' template (decision [0021](../decisions/0021-posts-and-item-pages.md)).

The cart lives only in the browser: `localStorage` key `shade-cart` holds SKUs and quantities (max 99 per line);
blocks update on the `shade:cart` window event. There is no cart on the server until checkout.

## Rules and limits

**Prices, VAT and shipping**

- Prices are entered in cents per variant. Currency is EUR only. Prices are never taken from the browser: the
  server reads the published variants at checkout and stores title, unit price and total per line.
- **VAT** ([decision 0028](../decisions/0028-vat-in-the-shop.md)): prices include VAT. Each product has a *VAT
  rate*: 21% (default), 9% or 0%. Products from before VAT rates existed are 21%. VAT per rate = round(amount ×
  rate / (100 + rate)); shipping's VAT is split over the rates by each rate's share of the goods (shipping alone:
  21%). Each order line keeps its rate and the order keeps the VAT per rate and in total, as charged. The product
  page says *incl. btw* / *incl. VAT*; the cart, both emails and the admin's order view list *Waarvan btw N%* /
  *including VAT N%* per rate. The same calculation (`shared/vat.ts`) runs in the cart and at checkout.
- **Other EU countries and businesses** ([decision 0029](../decisions/0029-eu-vat.md)), in `shared/eu-vat.ts`:
  - *Charge the customer's country VAT (One-Stop-Shop)* (off by default): a consumer in another EU country pays the
    same price, with the VAT of their country inside it, at its rate for the product's category (standard, reduced,
    zero); the order keeps the VAT country.
  - *Sell to businesses (reverse charge)* (off by default): the cart offers *I am ordering for a business* with the
    company name and VAT number. A business in another EU country with a VAT number of that country's format pays
    the price without VAT, and no VAT is charged; the cart shows *VAT reverse-charged*, and the order, the emails
    ("VAT reverse-charged (Article 196 VAT Directive): …, VAT number …") and the admin say so. A Dutch business pays
    Dutch VAT. A number that doesn't fit the country is refused ("This is not a VAT number of the delivery
    country"). Only the format is checked: check numbers in VIES yourself.
- Shipping is one amount per order from the settings, or the amount of the delivery country when *Shipping per
  country* sets one (a list of countries, each with its own amount in cents), plus the surcharge of *Shipping by
  weight* (decision [0030](../decisions/0030-shipping-by-weight.md)): the heaviest band the parcel reaches, by the
  sum of each line's variant weight (*Weight (grams)*, with packaging; empty = 0) × quantity. Free from the *Free
  shipping from* amount, in every country and at any weight, when that is set. The cart recalculates when the country changes, and checkout uses the
  same rule (`shippingFor`). The cart and emails say *Gratis* / *free*.
- Compare-at price: shown struck through before the price in the product grid, and available to other blocks as the
  products source's `compareAt` field. The product's SEO group is used by its item page.

**Stock and reservations**

- Stock is not part of the product content (publishing or restoring an old version must never reset it); it is
  kept per SKU in `commerce_stock` (on hand, reserved). Available = on hand − reserved.
- Variants without "Track stock" are unlimited. A tracked SKU with no stock set counts as 0, so it is sold out
  until someone sets stock.
- Visitors only see a signal, never counts: in stock, low (3 or fewer), out of stock, or untracked.
- At checkout, the tracked SKUs are locked in SKU order, checked, and reserved until "Hold stock while paying"
  runs out. If anything is short, nothing is reserved and the checkout is refused (CONFLICT, listing what is left).
  The last item is never sold twice by concurrent checkouts.
- The job `commerce.release-reservations` runs every minute (`releaseExpiredReservations`): pending orders past
  their reservation become **Expired** and their stock is released.
- Stock cannot be set below what is reserved (VALIDATION). Refunds do not put stock back; returns are counted by
  setting the stock again.

**Checkout and order numbers**

- `POST /api/visitor/commerce/checkout` needs an `Idempotency-Key` header (8–128 printable characters; see
  [request protection](protection.md)) and allows 10 requests per minute per IP. The cart block keeps one key per
  attempt in `sessionStorage`, so a double click or a retry gives one order and one payment. A retry with the
  same key returns the same order and payment page; if that attempt had failed, it is refused.
- Lines: 1–50, quantity 1–99 per line (and per SKU after merging duplicates). Unknown or unpublished SKUs are
  refused with VALIDATION. Name max 120, email max 254, address fields as in the form; country one of the shop's 14
  (`SHIPPING_COUNTRIES` in `shared/schema.ts`, the same list the cart offers; another is refused: "The shop does not
  ship to this country").
- Order numbers are `<year>-<six digits>` (e.g. `2026-000123`), a sequence per UTC year taken inside the checkout
  transaction. Failed checkouts keep their number.
- The payment goes through the payments service ([payments](payments.md)): Mollie's hosted checkout, in the
  page's language, with the description "<site name> <order number>" and the return address
  `<site URL>/<order page>?order=<id>`. If starting the payment fails, the order is marked Failed and its stock
  released.
- The terms checkbox is required in the browser; its text and the time are stored with the order (`terms`) and
  shown in the admin's order view ("Terms accepted: …").
- **Require accepting the terms** (shop setting, decision 11): checkout refuses an order without accepted terms
  (VALIDATION on `terms`, "Accept the terms to order"). The cart then always shows the checkbox: the block's own
  text, or "I accept the terms and conditions." / "Ik ga akkoord met de algemene voorwaarden."
- **SKUs are unique**: publishing a product is refused when one of its SKUs is used twice in it, or sold by another
  published product ("Another product already sells this SKU: …"), since stock is kept per SKU.

**After payment** (`onPaymentStatus`, called by the payments service for each new status)

- **Paid** (for a pending, expired or failed order): the reserved stock is taken and the order becomes Paid. If the
  reservation had lapsed, the stock is taken anyway when there is enough; otherwise the order is marked
  **oversold** (a warning in the admin and in the shop's email) for someone to decide. It is never refunded
  automatically. Repeated reports do nothing.
- **Failed or canceled** (for a pending order): Failed, stock released. **Expired**: Expired, stock released.

**Statuses and manual changes**

- Statuses: Pending, Paid, Failed, Expired, Shipped (`fulfilled`), Cancelled, Refunded.
- Manual changes: Paid → Shipped; Pending → Cancelled (stock released). A paid order is cancelled by refunding it.
  Anything else is refused (CONFLICT).
- Cancelling also cancels the Mollie payment where Mollie allows it (bank transfer and some other methods; a card or
  iDEAL payment that is still open cannot be cancelled and simply expires). If the customer still pays, the order
  becomes Paid like a late
  payment (taking the stock if there is some, otherwise marked oversold), the customer gets the usual confirmation,
  and the shop's email starts with "PAID AFTER IT WAS CANCELLED: … Ship it, or refund it under Orders."
- Refunds: paid or shipped orders only, any amount up to what is left. A full refund (of what is left) makes the
  order Refunded; a partial refund keeps its status and adds to the refunded amount. The order (and its payment)
  stays locked from the check until the refund is recorded, so refunds made at the same moment wait for each other
  and each sees what the previous one refunded.

**Emails** (sent through [email](email.md) when an order becomes paid; failures are logged, the order stays paid)

- To the customer: plain text, Dutch or English (the checkout's language, else the site's default language):
  greeting, the lines, shipping, total and the VAT in it per rate. Reply-to is the first notification address.
- To the shop (each "Email new orders to" address): English, with the customer, the lines and totals, and an
  OVERSOLD warning when relevant. Reply-to is the customer.
- To the customer when the order is marked shipped (decision 12): "Je bestelling … is onderweg" / "Your order … is on
  its way", with the delivery address and the lines.
- No emails on failure, cancellation or refund: the business tells the customer itself (a refund's reason goes to
  Mollie, which shows it to the customer).

**Switching off and uninstalling** ([plugins](../plugins.md))

- The turn-off dialog warns (does not block) when there are pending orders or paid orders not yet shipped.
- Because it holds data, the plugin name must be typed to confirm. Product pages can be redirected elsewhere while
  it is off; the redirects disappear when it is switched on again.
- While off, its routes answer 404 (cart and checkout stop working), the reservation job skips its ticks, and the
  payments service does not pass payment updates to it.
- Export and uninstall work as for any plugin: uninstall first backs up the settings, every row of the order
  tables and the products and categories, then deletes them.

**Personal data**

- Orders hold the customer's name, email and delivery address, the language and the amounts. They are not linked to
  a visitor account ([visitors](visitors.md)).
- Orders are kept seven years, the Dutch bookkeeping term, and then deleted with their lines (see
  [Data retention](retention.md)); a customer's orders are shown and exported on the [Personal data](privacy.md) screen but kept
  when they ask for deletion (bookkeeping law). The legal duty to keep them wins over a request to erase them
  within those seven years (decision 10): they are not anonymised early. Orders never paid go after 90 days
  (`commerce.unpaid-orders`, decision 27).
- The public status route reveals only the number and status, and only to someone with the order's random id.
- There is no MCP tool for orders: AI clients never see customers (decision 13).

## For developers

- Plugin: `shade/plugins/commerce/plugin.ts` (manifest: services, settings, collections, data source, tables,
  routes, payment handler, admin page with its badge, permissions, guards, blocks, publish check, job). See
  [plugins](../plugins.md).
- Shared: `shared/schema.ts` (Zod: `CheckoutInput`, `Order`, `OrderStatus`, `RefundInput`, `SetStockInput`,
  `StockQuery`…), `shared/collections.ts`, `shared/blocks.ts`, `shared/actions.ts`.
- Services: `server/service.ts` — `checkout`, `cartLines`, `shippingCents`, `orderStatus`, `getStockLevels`
  (public); `onPaymentStatus`, `releaseExpiredReservations`; `listOrders`, `getOrder`, `updateOrderStatus`,
  `refundOrder`, `listStock`, `setStock`; `publishedVariants` reads the published product versions' variants.
- Data source: `server/products.ts` (`commerce.products`, reads public entries as the system actor).
- Publish check: `uniqueSkus` (manifest `publishChecks`, `shade/features/entries/server/publish-checks.ts`).
- Tables (`server/commerce.sql.ts`, migrations `migrations/0000_tough_gideon.sql`, `0001_vat.sql` (`vat_cents` and
  `vat` on orders, `vat_rate` on lines) and `0003_eu_vat.sql` (`vat_country`, `reverse_charge`, `company`,
  `vat_number`; `vat_rate` with decimals)): `commerce_orders`,
  `commerce_order_lines`, `commerce_stock`, `commerce_reservations`, `commerce_order_numbers`. Database checks keep
  totals consistent (total = subtotal + shipping, refunded ≤ total, line total = unit × quantity, 0 ≤ reserved ≤ on
  hand). Products and categories are generated collection tables.
- Site: `site/*.astro`, `site/cart.ts` (cart storage helpers), `site/index.ts` (block components).
- Admin: `admin/OrdersPage.vue`, `admin/locales/{en,nl}.json`.
- Audit actions: `commerce.checkout`, `commerce.payment`, `commerce.orders.manage`, `commerce.stock.manage`
  ([audit](audit.md)).

API routes (`server/routes.ts`):

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `POST /api/visitor/commerce/checkout` | public, idempotent, 10/min/IP | Cart to order, start payment |
| `GET /api/visitor/commerce/stock?skus=` | public, 120/min/IP | Stock signals (1–100 SKUs) |
| `GET /api/visitor/commerce/cart?skus=` | public, 120/min/IP | Titles, prices, VAT rates and weights, plus shipping (per country and weight band) and the free-shipping amount |
| `GET /api/visitor/commerce/orders/:id/status` | public, 60/min/IP | Number and status |
| `GET /api/plugins/commerce/orders` | session | List (page, perPage, search, status) |
| `GET /api/plugins/commerce/orders/:id` | session | One order |
| `PATCH /api/plugins/commerce/orders/:id/status` | session | Shipped or cancelled, optional note |
| `POST /api/plugins/commerce/orders/:id/refund` | session | Refund (amount, reason) |
| `GET /api/plugins/commerce/orders/to-ship-count` | session | Paid orders not shipped yet: the sidebar badge |
| `GET /api/plugins/commerce/stock-levels` | session | Tracked SKUs with stock |
| `PUT /api/plugins/commerce/stock/:sku` | session | Set on-hand count |

## Tests

- `shade/plugins/commerce/plugin.test.ts`: the manifest passes the loader checks.
- `shade/plugins/commerce/server/service.test.ts` (Postgres, fake Mollie provider): checkout with server prices,
  merging lines, reservations and idempotent retry; unknown, unpublished and sold-out items refused; the last item
  never sold twice under concurrency; stock taken once on payment and both emails sent; release on failed payment
  and on expiry; late payment taken when stock is there, oversold when not; ship, cancel and refund with
  permissions (AI refused); stock never below reserved and rough public signals; cart pricing; the data source;
  required terms and the shipping countries; the order page in the customer's language; SKUs unique on publish;
  cancelling cancels the payment at Mollie, shipping emails the customer, the to-ship count; the compare-at price;
  One-Stop-Shop VAT for a consumer in Germany, reverse charge for a German business (and its email), a VAT number
  of another country refused; the weight surcharge once the parcel reaches a band, and the cart's weights.
- `shade/plugins/commerce/shared/vat.test.ts`: `shippingFor` per country, free shipping, and the heaviest weight band
  reached (decision 0030).
- `shade/plugins/commerce/shared/eu-vat.test.ts`: rates per country and category, VAT number formats, the same price
  with another country's VAT, a business abroad charged without VAT.
- `shade/plugins/commerce/server/turn-off.test.ts` (Postgres): product pages redirected while off and restored when
  on; uninstall backs up and deletes the products.
- `e2e/tests/plugins-commerce.spec.ts` (Playwright): switching the shop on and setting stock on the Stock tab; a
  duplicate SKU refused on publish; the *Require accepting the terms* and *Shipping by weight* settings; switching it off with redirects for
  product pages.
- `e2e/site-tests/site.spec.ts` ("a customer buys from the shop and pays"): product grid prices, variant choice on
  the product page, cart total with shipping, checkout through a fake Mollie, the order page shows paid and the cart
  is empty, the order and stock in the admin API. "The cart adds the weight surcharge …": two large posters (2 kg
  each) ship for € 4,95, three for € 7,95.
- `e2e/tests/zz-a11y.spec.ts` includes `/plugins/commerce/orders` in the accessibility check.

**By design**: orders from before VAT was recorded show no VAT breakdown; there is nothing to show it from.

## Open points

None known.
