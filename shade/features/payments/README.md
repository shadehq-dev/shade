# Payments

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Payments](https://docs.shadehq.dev/guide/services/payments) in the docs is made of in the code, and its tests.

## Code

- `shade/features/payments/shared/payments.ts`: schemas (`CheckoutInput`, `Payment`, `PaymentStatus`,
  `UpdatePaymentSettingsInput`, `MollieApiKey`, `RefundInput`, `PaymentListQuery`).
- `shade/features/payments/server/payments.ts`: `getPaymentSettings`, `updatePaymentSettings`,
  `isPaymentsConfigured`, `createCheckout`, `handlePaymentWebhook`, `listPayments`, `getPaymentById`,
  `refundPayment`, `registerPaymentHandler`.
- `shade/features/payments/server/providers/types.ts`: the `PaymentProvider` interface (`createPayment`,
  `getPayment`, `refund`, `parseWebhook`), so Stripe or others can be added.
- `shade/features/payments/server/providers/mollie.ts`: Mollie API v2 over `fetch`, no SDK.
- `shade/features/payments/server/payments.sql.ts`: the `payments` table. Settings live in `capability_settings`
  (`shade/features/capabilities/server/settings.ts`).
- `shade/features/payments/admin/pages/payments.vue` and `admin/locales/{en,nl}.json`.
- API: `GET /api/payments/settings`, `PUT /api/payments/settings`, `GET /api/payments` (query `page`, `perPage`,
  `status`, `source`) in `apps/api/src/http/controllers/payments.ts`; `POST /api/v1/user/payments/webhook` in
  `apps/api/src/routes/user.ts` (`http/controllers/payments.ts`; only where the instance serves the public role).
- Plugins: declare `capabilities: { payments: {} }` (the plugin needs setup until payments are configured).
  `createCheckout`, `getPaymentById`, `cancelPayment` and `refundPayment` work only with the context SHADE gave the
  plugin's code, refuse it without the capability, and reach only that plugin's own payments (another plugin's are
  NOT_FOUND) and
  `payments: { onStatus }` in the manifest (`shade/kernel/plugins/define.ts`); the loader registers the handler
  (`shade/kernel/plugins/loader.ts`). See [Writing a plugin](https://docs.shadehq.dev/developers/plugins).
- Users today: `plugins/commerce` (its own repository) (`checkout`, `onPaymentStatus`, `refundOrder` in `server/service.ts`). The
  `appointments` plugin uses email only.
- Tests and local development: `ServiceContext.payments` replaces the provider, `ServiceContext.providerUrls.mollie`
  points Mollie elsewhere, and `ServiceContext.apiUrl` gives the webhook address.

## Tests

- `shade/features/payments/server/payments.test.ts` (Postgres): the key is sealed and test/live detected; editors
  are refused; one checkout per idempotency key, with the right webhook address; webhooks follow the provider and
  tell the plugin each change once; a failed handler is retried on the next webhook; a wrong amount counts as
  failed; refunds stay within what was paid; checkouts are refused until payments are set up; a refund Mollie made
  without a record is taken over (never refunded twice); two checkouts with one key at once give one payment; the
  payments that still need the key are counted.
- `shade/features/payments/server/providers/mollie.test.ts`: integer amount conversion, payment creation with the
  idempotency header, reading status, amount and the refunded amount, refunds, and parsing only a `tr_…` id from a
  webhook.
- `plugins/commerce/server/service.test.ts`: the shop's checkout, paid/failed/expired payments, late payments
  marked oversold, and refunds, with an in-memory provider.
- `e2e/tests/payments.spec.ts`: an invalid key is refused, a test key gives "Test mode", and the key is never shown
  or returned again; the status and plugin filters; removing the key.
- `plugins/commerce/e2e/commerce.spec.ts`: sets up payments with a test key so the shop can be switched on.

**By design**: only Mollie and only EUR. Another provider
implements `PaymentProvider`.
