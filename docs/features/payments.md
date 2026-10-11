# Payments

Payments lets plugins that charge money take payments from visitors. Today the shop (the `commerce` plugin) is its
only user. Visitors pay on Mollie's own hosted checkout page, so card and bank details never reach the SHADE
server (decision [0006](../decisions/0006-hosted-payments.md)). It is a foundation service in core (decision
[0012](../decisions/0012-foundation-services.md)): one payment integration that any plugin can use. The client
uses their own Mollie account and enters its API key in the admin.

## What users can do

Admins:

- Enter a Mollie API key on the Payments screen. A `test_…` key runs everything in test mode, where no real money
  is taken. A `live_…` key takes real payments. Whether payments run in test or live mode is shown at the top of
  the screen.
- Replace the key by typing a new one. A saved key is never shown again.
- See every payment taken, newest first, 20 per page: when, what it was for, the amount (with any refunded
  amount), the plugin that started it, its status, and a "Test" badge for test payments.

Visitors (through a plugin such as the shop):

- Start a checkout on the site, pay on Mollie's hosted page, and return to a page of the site that the plugin
  chooses.

Plugins (code, not people):

- Start a hosted checkout (`createCheckout`), hear about every status change of their payments, and refund all or
  part of a paid payment (`refundPayment`).

The service does not take any action by itself: it has no refund button, no filters on the screen, and no manual
status changes. Refunds are made from the plugin that owns the payment (for the shop: the **Refund** button on the
Orders page).

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| See the Payments screen, settings and payment list | `settings.read` (API), `settings.update` (sidebar entry) | admin |
| Save the Mollie key | `settings.update` | admin |
| Start a checkout | none in the service; the plugin's own route checks | visitors, through the plugin |
| Refund a payment | none in the service; the plugin checks its own permission | shop: `commerce.orders.manage` (admin, editor) |
| Webhook from Mollie | none (public route) | Mollie |

Editors and the `ai` role cannot see or change the payment settings or the list (see [Users](users.md)).

## In the admin

**Payments** (sidebar, under the site-management links; route `/payments`; icon: credit card). The entry shows for
anyone with `settings.update`, which is admins only. It is always listed, whether or not a plugin needs payments.

- Header badge: **Live: real payments**, **Test mode**, or **Not set up** (no key stored). A **Save** button, hidden
  for users who may not change settings.
- Intro text explaining that visitors pay on Mollie's own page and card details never reach the site.
- **Mollie** card with an **API key** field (a password field). Help text: "Starts with test_ or live_." Once a key
  is stored: "A key is saved. Type a new one to replace it." and the field shows dots as a placeholder. Saving with
  the field empty keeps the stored key.
- **Payments** list: columns **When**, **For**, **Amount** (in euros, e.g. "€25.50 (€20.00 refunded)"),
  **Plugin**, **Status** (Open, Pending, Paid, Failed, Canceled, Expired) and a **Test** badge. Empty state: "No
  payments yet." Pagination appears above 20 payments.
- Toasts: "Payment settings saved" or "Could not save the payment settings" with the reason (for example an invalid
  key).

The screen is also in Dutch. The Plugins page uses the same settings: a plugin that lists `payments` among its
services shows as "needs setup" until a key is stored (see [../plugins.md](../plugins.md)).

## On the website

Nothing directly; payments are started by plugins. The flow for a visitor of the shop:

1. The visitor checks out. The shop's route (`POST /api/visitor/commerce/checkout`, which needs an
   `Idempotency-Key` header) creates an order, reserves stock and calls `createCheckout`.
2. The service creates a payment row, asks Mollie for a payment and returns Mollie's checkout URL. The visitor is
   sent there. The checkout uses the page language when Mollie knows it (`nl`, `en`, `de`, `fr`, `es`, `it`).
3. The visitor pays (or cancels) on Mollie's page. Mollie sends them back to the plugin's `redirectUrl` (for the
   shop: its confirmation page, which polls the order status).
4. Mollie calls `POST /api/visitor/payments/webhook` with the form body `id=tr_…`. SHADE ignores everything else in
   the request, fetches the payment from Mollie again, stores its status, and tells the plugin.

## Rules and limits

**Statuses.** `open`, `pending`, `paid`, `failed`, `canceled`, `expired`. They follow Mollie's statuses; Mollie's
`authorized` counts as `pending`, and an unknown Mollie status is an error. A new payment starts as `open`. After
that, the status is whatever Mollie reports on each webhook; the service does not restrict transitions. A refund
does not change the status: it only increases the refunded amount.

**Amount checks.** When Mollie reports `paid` but the amount or currency differs from what was asked, the payment
is marked `failed` and a warning is logged.

**Amounts and currency.** Amounts are whole cents (integers) everywhere, from 1 cent to 100,000,000 cents
(€1,000,000). The currency is always EUR. Conversion to and from Mollie's `"12.34"` strings uses integer math.

**Checkout input.** `source` is the plugin name (lowercase, max 64), `reference` the plugin's own record (an order
id, max 200), `description` 1–255 characters, `redirectUrl` a URL, `idempotencyKey` 8–200 characters.

**Idempotency.** A checkout with the same `source` and `idempotencyKey` returns the payment already started instead
of creating a second one (unique index on both columns). The key is also sent to Mollie as `<source>:<key>`, so a
retried request cannot create two payments there. If an earlier attempt failed before a checkout URL was stored,
the retry reuses the same payment row and tries Mollie again. The shop uses `order:<order id>` as key, and its
checkout route requires the visitor's `Idempotency-Key` header on top.

**Refunds.** Only `paid` payments can be refunded, in full or in part, as long as the total stays within the
amount paid ("At most N cents can still be refunded"). An optional reason (max 255 characters) is passed to Mollie
as the refund description. Who may refund is decided by the plugin; the shop allows admins and editors
(`commerce.orders.manage`) and refunds what is left by default.

**Plugin notifications.** The plugin's `payments.onStatus` runs once per new status. The last status it handled is
stored (`handled_status`); if the handler throws, the webhook answers with an error and Mollie retries later,
giving the plugin another go. No handler runs while the plugin is switched off.

**Test and live.** The mode comes from the key: `test_…` is test, `live_…` is live. Each payment records the mode
it was created in, shown as the **Test** badge. A key must match `test_` or `live_` followed by at least 20 letters
or digits.

**What is stored.** Per payment: plugin, reference, amount, refunded amount, currency, description, status,
provider, mode, Mollie's payment id, the checkout URL, the idempotency key and the time it was paid. No card or bank
data, and no visitor details. The API key is sealed with the vault (`APP_SECRET`) in `service_settings` and never
returned to the browser; if `APP_SECRET` changes, the key has to be entered again.

**Audit entries** (see [Audit](audit.md)): saving the settings (`settings.update`, "Updated the payment settings
(mollie, test)", with the names of changed secrets, never their values) and each refund (also logged as
`settings.update`, target type `payment`, "Refunded N cents of …"). Starting a checkout and webhook updates are not
audited by the service; the shop audits its own order changes.

**Failures.**

- Payments not set up: checkouts are refused with CONFLICT "Payments are not set up".
- No `PUBLIC_URL`: checkouts are refused, because Mollie needs a webhook address
  (`<PUBLIC_URL>/api/visitor/payments/webhook`).
- Mollie refuses or does not answer within 10 seconds: the payment is marked `failed` and the checkout fails with
  CONFLICT "The payment could not be started: …" (Mollie's own error text, never the key). The shop then marks the
  order failed and releases its stock.
- Webhook without a valid payment id (`tr_…`): refused with VALIDATION. A payment id SHADE does not know is ignored
  and answered with OK, so nothing is revealed.
- Webhook while SHADE cannot reach Mollie, or the plugin handler throws: the request fails and Mollie retries it
  on its own schedule. Until a webhook gets through, the payment keeps its old status.

## For developers

- `shade/features/payments/shared/payments.ts`: schemas (`CheckoutInput`, `Payment`, `PaymentStatus`,
  `UpdatePaymentSettingsInput`, `MollieApiKey`, `RefundInput`, `PaymentListQuery`).
- `shade/features/payments/server/payments.ts`: `getPaymentSettings`, `updatePaymentSettings`,
  `isPaymentsConfigured`, `createCheckout`, `handlePaymentWebhook`, `listPayments`, `getPaymentById`,
  `refundPayment`, `registerPaymentHandler`.
- `shade/features/payments/server/providers/types.ts`: the `PaymentProvider` interface (`createPayment`,
  `getPayment`, `refund`, `parseWebhook`), so Stripe or others can be added.
- `shade/features/payments/server/providers/mollie.ts`: Mollie API v2 over `fetch`, no SDK.
- `shade/features/payments/server/payments.sql.ts`: the `payments` table (migration
  `shade/platform/db/migrations/0013_payments.sql`). Settings live in `service_settings`
  (`shade/features/services/server/settings.ts`).
- `shade/features/payments/admin/pages/payments.vue` and `admin/locales/{en,nl}.json`.
- API: `GET /api/payments/settings`, `PUT /api/payments/settings`, `GET /api/payments` (query `page`, `perPage`,
  `status`, `source`) in `apps/admin/server/app/routes/admin/payments.ts`; `POST /api/visitor/payments/webhook` in
  `apps/admin/server/app/app.ts` (only where the instance serves the public role).
- Plugins: declare `services: ['payments']` (the plugin needs setup until payments are configured) and
  `payments: { onStatus }` in the manifest (`shade/platform/plugins/define.ts`); the loader registers the handler
  (`shade/platform/plugins/loader.ts`). See [../plugins.md](../plugins.md).
- Users today: `shade/plugins/commerce` (`checkout`, `onPaymentStatus`, `refundOrder` in `server/service.ts`). The
  `appointments` and `contact-form` plugins use email only.
- Tests and local development: `ServiceContext.payments` replaces the provider, `ServiceContext.mollieApiUrl`
  points Mollie elsewhere, and `ServiceContext.publicUrl` gives the webhook address.

## Tests

- `shade/features/payments/server/payments.test.ts` (Postgres): the key is sealed and test/live detected; editors
  are refused; one checkout per idempotency key, with the right webhook address; webhooks follow the provider and
  tell the plugin each change once; a failed handler is retried on the next webhook; a wrong amount counts as
  failed; refunds stay within what was paid; checkouts are refused until payments are set up.
- `shade/features/payments/server/providers/mollie.test.ts`: integer amount conversion, payment creation with the
  idempotency header, reading status and amount, refunds, and parsing only a `tr_…` id from a webhook.
- `shade/plugins/commerce/server/service.test.ts`: the shop's checkout, paid/failed/expired payments, late payments
  marked oversold, and refunds, with an in-memory provider.
- `e2e/tests/payments.spec.ts`: an invalid key is refused, a test key gives "Test mode", and the key is never shown
  or returned again.
- `e2e/tests/plugins-commerce.spec.ts`: sets up payments with a test key so the shop can be switched on.

## Open points

- The Payments screen is always in the admin sidebar for admins. Decision 0012 says a service appears once a
  plugin that requires it is switched on.
- There is no way in the admin to remove a stored key: the API accepts `mollieApiKey: null`, but the screen has no
  button for it.
- The list API supports filters by status and plugin; the screen does not offer them.
- Refunds are audited with the action `settings.update`, not a payments-specific action.
- **Bug: refunds at the same moment can be under-recorded.** `refundPayment` reads the payment without a lock, calls
  Mollie, then writes `refundedCents = <value it read> + amount`. Two partial refunds at the same moment both pass
  the check; Mollie accepts both when together they stay within the amount paid, but the second write overwrites
  the first, so SHADE records less than was refunded. Mollie still refuses refunding more than was paid. Fix: lock
  the row (`for update`) and add in SQL (`refunded_cents + amount`). A refund Mollie made is also lost from the
  record if the database update then fails.
- Two checkouts with the same key at the same moment would both try to insert a row; the second hits the unique
  index and fails with a database error rather than returning the first payment. The shop's idempotency layer makes
  this unlikely.
- The shop accepts a refund reason up to 500 characters, but the payments service allows 255, so a longer reason
  would be refused. The Orders page does not send a reason today.
- Webhooks and refunds always use the key that is stored now. Switching from a test to a live key (or another
  account) probably makes later webhooks for older payments fail, because Mollie does not know them under the new
  key. Unverified.
- The webhook route has no rate limit; the safety comes from re-fetching the payment from Mollie.
- Only Mollie and only EUR are supported.
