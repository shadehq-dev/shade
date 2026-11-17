# Payments

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Payments](https://docs.shadehq.dev/guide/services/payments) in the docs is made of in the code, and its tests.

## Code

- `shade/features/payments/shared/payments.ts`: schemas (`CheckoutInput`, `Payment`, `PaymentStatus`,
  `UpdatePaymentSettingsInput`, `MollieApiKey`, `RefundInput`, `PaymentListQuery`).
- `PAYMENT_TRANSITIONS` (`server/payments.ts`): the moves a status may make; `paid` is final (a refund is `refunded_cents`), a finished payment never reopens. The webhook locks the payment row before it asks the provider.
- `shade/features/payments/server/payments.ts`: `getPaymentSettings`, `updatePaymentSettings`,
  `isPaymentsConfigured`, `createCheckout`, `handlePaymentWebhook`, `deliverMissedPaymentStatuses`, `listPayments`,
  `getPaymentById`, `getPaymentsByIds` (several of the plugin's own in one query), `cancelPayment`, `refundPayment`,
  `registerPaymentHandler`, `unregisterPaymentHandler`.
- `shade/features/payments/server/providers/types.ts`: the `PaymentProvider` interface (`createPayment`,
  `getPayment`, `refund`, `webhookId`: where a webhook names the payment, verified by fetching back with
  `verifyByFetchingBack`, decision 0049 point 9.9), so Stripe or others can be added.
- `shade/features/payments/server/providers/mollie.ts`: Mollie API v2 over `fetch`, no SDK, each call through the circuit breaker of decision 0019 point 13 (`shade/kernel/breaker.ts`, `throughBreaker`),
  owner `payments`. While it is open `createCheckout` answers UNAVAILABLE (`payments.errors.unavailable`, 503 with
  `Retry-After`) and leaves the payment as it was, so the same idempotency key starts it once Mollie is back; a webhook
  answers 503 and Mollie sends it again.
- `shade/features/payments/server/payments.sql.ts`: the `payments` table. Settings live in `provider_settings`
  (`shade/features/providers/server/settings.ts`).
- `shade/features/payments/admin/pages/payments.vue` and `admin/locales/{en,nl}.json`.
- API: `GET /api/payments/settings`, `PUT /api/payments/settings`, `GET /api/payments` (query `page`, `perPage`,
  `status`, `source`) in `apps/api/src/http/controllers/payments.ts`; `POST /api/v1/user/payments/webhook` in
  `apps/api/src/routes/user.ts` (`http/controllers/payments.ts`; only where the instance serves the public role).
- Plugins: declare `capabilities: { payments: {} }` (the plugin needs setup until payments are configured).
  `createCheckout`, `getPaymentById`, `cancelPayment` and `refundPayment` (both audited: `payments.cancel`,
  `payments.refund`) work only with the context SHADE gave the
  plugin's code, refuse it without the capability, and reach only that plugin's own payments (another plugin's are
  NOT_FOUND) and
  `payments: { onStatus }` in the manifest (`shade/kernel/plugins/define.ts`); the loader registers the handler
  (`shade/kernel/plugins/loader.ts`). See [Writing a plugin](https://docs.shadehq.dev/developers/plugins).
- Users today: `plugins/commerce` (its own repository) (`checkout`, `onPaymentStatus`, `refundOrder` in `server/service.ts`). The
  `appointments` plugin uses email only.
- Tests and local development: `ServiceContext.payments` replaces the provider, `ServiceContext.providerUrls.mollie`
  points Mollie elsewhere, and `ServiceContext.apiUrl` gives the webhook address.

## The switch

Optional (`optional: true` in `feature.ts`): an admin switches it off under Settings, Features (decision 0004 point 20.5, `features/settings/server/features.ts`, `kernel/features.ts`). Off: `featureOn('payments')` heads the `/api/payments` group and the provider's webhook (`/api/v1/user/payments/webhook`), which answer 404; a plugin's call into it is refused with NOT_FOUND (`CapabilityDefinition.feature`). Its Payments screen and sidebar entry are hidden. Tables and rows stay. Tested in `test/features/settings/server/features.test.ts` and `e2e/tests/features.spec.ts`. Paused (decision 0004 point 20.6, `features/plugin-manager/server/feature-health.ts`): after repeated failures SHADE pauses it; the same gates stop its background work, and `featureOn` answers UNAVAILABLE (503) instead of NOT_FOUND until an admin resumes it.

## Tests

- Decision 0019 point 13: `shade/test/features/payments/server/payments.test.ts` (UNAVAILABLE while the breaker is open, the
  payment not failed) and `shade/test/features/payments/server/providers/mollie.test.ts` (it opens on 503s, never on 404s).

- `shade/test/features/payments/server/payments.test.ts` (Postgres): the key is sealed and test/live detected; editors
  are refused; one checkout per idempotency key, with the right webhook address; webhooks follow the provider and
  tell the plugin each change once; a failed handler is retried on the next webhook; a wrong amount counts as
  failed; refunds stay within what was paid; checkouts are refused until payments are set up; a refund Mollie made
  without a record is taken over (never refunded twice); two checkouts with one key at once give one payment; the
  payments that still need the key are counted.
- `payments.test.ts` also: a late `open` leaves a paid payment paid, refunds are still taken over, a finished payment never reopens, and two webhooks at the same moment end in the later provider status.
- `shade/test/features/payments/server/providers/mollie.test.ts`: integer amount conversion, payment creation with the
  idempotency header, reading status, amount and the refunded amount, refunds, and parsing only a `tr_…` id from a
  webhook.
- `shade-plugin-commerce` `test/server/service.test.ts`: the shop's checkout, paid/failed/expired payments, late payments
  marked oversold, and refunds, with an in-memory provider.
- `e2e/tests/payments.spec.ts`: an invalid key is refused, a test key gives "Test mode", and the key is never shown
  or returned again; the status and plugin filters; removing the key.
- `plugins/commerce/e2e/commerce.spec.ts`: sets up payments with a test key so the shop can be switched on.

**By design**: only Mollie and only EUR. Another provider
implements `PaymentProvider`.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- Admin screen at `/payments`, sidebar entry shown with `settings.update`; the settings answer carries the count of
  payments that still need the key (`needKey`). A plugin that lists `payments` among its capabilities shows "needs
  setup" on the Plugins page until a key is stored.
- Visitor flow for the shop: `POST /api/v1/user/commerce/cart/checkout` (needs an `Idempotency-Key` header) turns
  the server's cart into an order, reserves stock and calls `createCheckout`; the service creates a payment row, asks Mollie for a payment and
  returns Mollie's checkout URL; the checkout locale is passed when Mollie knows it (`nl`, `en`, `de`, `fr`, `es`,
  `it`); Mollie sends the visitor to the plugin's `redirectUrl` (the shop's confirmation page polls the order status);
  Mollie calls `POST /api/v1/user/payments/webhook` with the form body `id=tr_…`, everything else in the request is
  ignored, the payment is fetched from Mollie again, its status stored and the plugin told.
- Statuses `open`, `pending`, `paid`, `failed`, `canceled`, `expired`; Mollie's `authorized` counts as `pending`, an
  unknown Mollie status is an error, also in an answer to a cancel. A status moves only as `PAYMENT_TRANSITIONS`
  allows: `paid` is final; `failed`, `canceled` and `expired` move only to `paid`. Amounts are integer cents everywhere (1
  to 100,000,000); currency always EUR; conversion to and from Mollie's `"12.34"` strings uses integer math.
- `createCheckout` input: the plugin's name from its context is stored as the payment's `source`; `reference` max 200,
  `description` 1-255, `redirectUrl` a URL, `idempotencyKey` 8-200 characters. Same plugin and `idempotencyKey` returns
  the payment already started (unique index on both columns; two requests at the same moment both get the one row); the
  key is sent to Mollie as `<source>:<key>`; a retry after a failure before a checkout URL was stored reuses the
  payment row. The key gives its checkout back only while the payment can be paid (open or pending); CONFLICT for a
  finished one, or for another amount. A start sets `open` only on a row no webhook moved on, and marks a failure only
  when no other start with the key got a checkout meanwhile (that checkout is given back instead). Whether payments
  are set up is read from the settings alone; the payments that still need the key are counted for the settings
  screen only. The shop uses `order:<order id>` as key and its checkout route requires the visitor's `Idempotency-Key`
  header on top.
- Refunds: the payment row stays locked from the check until the refund is recorded, so concurrent refunds of one
  payment wait for each other. Before refunding and on every webhook the service reads Mollie's `amountRefunded` and
  takes the higher amount over.
- Plugin notifications: `payments.onStatus` runs once per new status; the last handled status is stored in
  `handled_status`, cleared when a webhook takes over a refund SHADE did not record (made in Mollie's dashboard), so
  the plugin hears the payment again with its new `refundedCents` (tested in `payments.test.ts`); if the handler throws, the webhook answers with an error and Mollie retries later. No handler runs
  while the plugin is off; when switched on again, `deliverMissedPaymentStatuses` passes on every status not handled
  yet (`handled_status` behind `status`). The handler acts as the plugin itself with only what its manifest's `uses`
  lists.
- Storage and audit: the Mollie key is sealed with the vault (`APP_SECRET`) in `provider_settings`; the payments
  table stores the idempotency key and checkout URL. A refund is audited as `payments.refund` on target type `payment`.
- Failures: payments not set up refuses checkouts with CONFLICT "Payments are not set up"; without `SHADE_API_URL`
  checkouts are refused because Mollie needs the webhook address `<SHADE_API_URL>/api/v1/user/payments/webhook`; Mollie
  refusing or not answering within 10 seconds marks the payment `failed` and fails the checkout with CONFLICT "The
  payment could not be started: …"; a webhook without a valid `tr_…` id is VALIDATION; an unknown payment id is ignored
  and answered OK; when Mollie cannot be reached or the handler throws the webhook request fails and Mollie retries.
