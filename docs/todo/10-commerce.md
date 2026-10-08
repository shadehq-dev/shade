# Phase 10 — Commerce module: todo

Implemented already: the module structure (`modules/commerce`): products and categories as collections,
orders/lines/stock/reservations/order numbers/webhook events as module tables (with check constraints),
the `PaymentProvider` interface, routes (visitor: checkout, Mollie webhook, stock; admin: orders, status,
refund, stock), permissions, the reservation-release job declaration, MCP tool (admin-only), the orders page
shell and Astro components. Module contract additions: `collections`, `jobs`, `rawBody`, `startModuleJobs`.
Verified: the module, the API and the admin typecheck with commerce enabled.

Commerce is **not enabled** by default. Decision record: docs/decisions/0006-hosted-payments.md.

## 0. Enable on an instance
- [ ] Add `@shadecms/commerce` to `packages/config/package.json` and to the list in `packages/config/src/modules.ts`
- [ ] In apps/api: read `COMMERCE_MOLLIE_API_KEY` (+ shipping/reservation settings) in `src/config.ts` and call
      `configureCommerce({ provider: createMollieProvider({ apiKey }), siteUrl, publicApiUrl, … })` at startup
- [ ] `pnpm db:collections && pnpm db:generate` (products/categories tables) and
      `pnpm --filter @shadecms/commerce db:generate` (module tables); review both migrations

## 1. Prerequisites from earlier phases
- [ ] Phase 08 `rateLimit` and `idempotency` middleware, wired from the route options
- [ ] Phase 09 collection service (published product versions are read at checkout)
- [ ] `startModuleJobs` (`packages/modules/src/loader.ts`) and the TODOs in `apps/api/src/server.ts` / `runtime.ts`

## 2. Payments — `modules/commerce/src/payments/mollie.ts`
- [ ] `createMollieProvider` (fetch-based; integer cents; no API key in logs) + tests with an injected fetch

## 3. Service — `modules/commerce/src/service.ts`
Turn the `it.todo` cases in `service.test.ts` into integration tests against Postgres as you go —
especially the stock race, duplicate webhooks and idempotent retries.
- [ ] `checkout`
- [ ] `handlePaymentWebhook`
- [ ] `releaseExpiredReservations`
- [ ] `getStockLevels`, `setStock`
- [ ] `listOrders`, `getOrder`, `updateOrderStatus`, `refundOrder`
- [ ] Order confirmation email (reuse the contact-form notification approach; ask before adding SMTP)

## 4. Admin — `modules/commerce/src/admin/OrdersPage.vue`
- [ ] List, filters, detail, fulfil/cancel/refund actions, stock management

## 5. Site — `modules/commerce/src/astro/`
- [ ] `cart.ts` (localStorage cart, checkout with a stable Idempotency-Key)
- [ ] `AddToCart.astro`, `CartDrawer.astro`, `OrderConfirmation.astro` (+ a public order-status route)
- [ ] Shop pages in apps/site: `src/pages/shop/[slug].astro` (getStaticPaths from
      `shade.collection('commerce-products').all()`), a category listing, and `/order` using OrderConfirmation

## 6. MCP
- [ ] `commerce_list_orders` handler (admin-only; stays off the AI surface unless the client consents)
