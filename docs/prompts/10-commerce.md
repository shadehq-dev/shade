# Phase 10: Commerce module

Read CLAUDE.md and docs/ (including docs/decisions) first. Scaffolding mode. Ask before adding a payment SDK — a fetch-based client is preferred.

## Shape
- `modules/commerce`, built on the module contract and collections.
- Editable catalogue as collections: products (with variants as a repeater: sku, price in cents, stock), categories.
- Transactional records as module tables, not collections: orders, order lines, payments, stock reservations, idempotency keys.

## Flow
- Product pages are static; the cart lives in the visitor's browser.
- Public API (public role only): `POST /checkout` validates the cart against current prices and stock, reserves stock in one transaction (row locks), creates the order and a hosted payment at the provider (Mollie first, behind a `PaymentProvider` interface), and returns the redirect URL. Requires an `Idempotency-Key` header.
- `POST /webhooks/<provider>`: verify the signature, re-fetch the payment from the provider (never trust the webhook body), mark the order paid or release the reservation. Idempotent.
- Reservations expire (stub a sweeper with JSDoc).
- Card data never touches the server (hosted checkout).

## Admin
- Orders page (list, detail, status changes, refund action as TODO), sidebar entry, permissions `commerce.orders.read|manage`.

## Site
- Astro shells: add-to-cart button, cart drawer, checkout redirect, order confirmation page.

## Done when
- Typechecks, tests pass with `it.todo` cases for stock races, double webhooks and idempotent checkout; `docs/todo/10-commerce.md` exists.
