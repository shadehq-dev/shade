# Webhooks

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Webhooks](https://docs.shadehq.dev/guide/services/webhooks) in the docs is made of in the code, and its tests.

## Code

- `shade/modules/webhooks/webhooks/shared/webhooks.ts`: `WebhookEndpointInput` (an https `url`, 1 to 100 `events` as
  `<plugin>.<event>`, `description`, `enabled`) and the types `WebhookEvent`, `WebhookEndpoint`,
  `WebhookEndpointCreated` (with the `secret`, once), `WebhookDelivery`, `WebhookDeliveryPage`.
- `shade/modules/webhooks/webhooks/server/webhooks.ts` (the `webhooks` module, decision 0013 point 16):
  - `listWebhookEvents`, `listWebhookEndpoints`, `createWebhookEndpoint` (a new `whsec_…` secret sealed with the
    vault, given back once), `updateWebhookEndpoint` (locks the row; `baseUpdatedAt`, the `updatedAt` the form
    loaded, refuses a change over a newer one with CONFLICT `common.errors.changedMeanwhile`; NOT_FOUND once it is
    removed), `deleteWebhookEndpoint`, `listWebhookDeliveries` and
    `resendWebhookDelivery` (only a `failed` one: back to `queued` with a new job; CONFLICT otherwise), all
    `packages.manage`, audited `webhooks.create`, `webhooks.update`, `webhooks.delete` and `webhooks.resend`. An
    event no module that is on declares is VALIDATION.
  - The adapter (decision 0014): `subscribeAll('webhooks.send', …)` hears every catalog event with an external view,
    on the worker, in that view. Per event: a module's only while it declares the `webhooks` capability (skipped
    optional: none; a check that fails for any other reason is thrown, so the event is tried again, never dropped);
    `entries.entry.saved` (`externalOptIn`) only for addresses with `sendDrafts`. One `queued` row
    per enabled address that takes the event (`event_id`, unique per address: a delivery run twice writes nothing
    new), and a job of `webhooks.deliver` for each. No delivery is written for an event no enabled address takes
    (`wants`). `listWebhookEvents` offers the catalog's: core's, and the modules' that are on, with `drafts` and
    `personal`; an address with a drafts event and no `sendDrafts` is VALIDATION `webhooks.errors.draftsNotAsked`.
  - The delivery machine is `shade/kernel/deliveries.ts`, shared with channels: `claimDelivery` (a `queued` delivery, or one cut off while `sending` for longer than `SENDING_CUT_OFF_MS`, becomes `sending` with its try counted), `settleTry` (through `settleDelivery(db, table, key, set, { status?, attempts? })`: a try settles its delivery only while the row is still in the claim it made, `sending` and its `attempts`), `giveUpDelivery` (the queue's last word), `deliveryPage` (the log) and `shownStatus` (a delivery cut off shows as `queued`). A try cut off and claimed again that finishes late changes nothing. Tested on its own in `shade/test/kernel/deliveries.test.ts`.
  - `webhookQueue` (`webhooks.deliver`, core's queue): each try claims its delivery (`queued` → `sending`), signs the
    message and sends it with `postWebhook` (breaker owner `webhooks`, decision 0018 point 13: while the address's host has its
    breaker open nothing is sent, the delivery goes back to `queued` with its try not counted and the job waits;
    `kernel/post-webhook.ts`, with a `body`, `headers` and the redirect wording
    `webhookRedirectMessage` of `kernel/webhook-addresses.ts`: a redirect is never followed, and says where it points in a webhook's words); a failed
    try goes back to `queued`, the last (`WEBHOOK_RETRIES` 5 after the first, `WEBHOOK_BACKOFF_MS` a minute) to
    `failed`, in the error log (`package:<name>`, scope `webhooks.deliver`). An address switched off fails its waiting
    deliveries.
  - `failedWebhooksOf(db, plugin)`: the module's health counts them (`modules/packages/packages/server/health.ts`).
  - `setWebhookSeams` replaces the network (tests).
- `shade/modules/webhooks/webhooks/server/signing.ts`: `generateWebhookSecret`, `signWebhook(secret, id, timestamp, body)`
  (`v1,` and the base64 HMAC-SHA256 of `<id>.<timestamp>.<body>`) and `webhookHeaders`, the Standard Webhooks spec.
- `shade/modules/webhooks/webhooks/server/kept-data.ts`: privacy finds and erases the deliveries whose message names an
  address (`webhook-deliveries`), and retention purges the log (30 days by default, at least 7).
- `shade/modules/webhooks/webhooks/server/webhooks.sql.ts`: `webhook_endpoints` (url, events, description, `secret_sealed`,
  enabled, `send_drafts`, created_by, created_at, updated_at) and `webhook_deliveries` (endpoint → on delete cascade,
  module, event, `event_id`, payload, status, attempts, response_status, error, created_at, at); migrations
  `0023_webhooks` and `0070_webhooks_send_drafts_and_event_id`.
- The capability (`modules/packages/packages`): `webhooks: {}` sends the events the module `emits` with an external view,
  each a line of the consent (given by the `emits` part); it takes no parameters.
- The admin screen: `shade/modules/webhooks/webhooks/admin/pages/webhooks.vue`, texts under `webhooks.*`. Its delivery log, status cells, copying the secret, reloading the form and removing an address are the admin's `useDeliveryLog` (`apps/admin/app/composables/useDeliveryLog.ts`), shared with Channels.
- API (`apps/api/src/http/controllers/webhooks.ts`, mounted at `/api/webhooks`):
  - `GET /api/webhooks/events`, `GET /api/webhooks`, `POST /api/webhooks`, `PUT /api/webhooks/:id`,
    `DELETE /api/webhooks/:id`
  - `GET /api/webhooks/:id/deliveries?page=`, `POST /api/webhooks/:id/deliveries/:delivery/resend`
- A module sends an event with the SDK's `emit` (events feature); the SDK's server entry exports the types
  `ModuleEventListener` and `ModuleSubscription`.
- Tests: `shade/test/modules/webhooks/webhooks/server/webhooks.test.ts` (addresses, deliveries, a module's events) and
  `core-events.test.ts` (core's events in their external view, an entry's address, drafts only where asked, one
  delivery per address and event).

## The switch

Switchable (`switch: true` in `shade/exports/modules.ts`): an admin switches it off under Settings, Modules (decision 0003 point 20.5, `modules/settings/settings/server/module-switches.ts`, `kernel/module-switch.ts`). Off: `moduleOn('webhooks')` heads the `/api/webhooks` group (404); the queues `webhooks.deliver` and `events.deliver` carry `feature: 'webhooks'`, so deliveries wait; a module's call into the `webhooks` and `events` capabilities is refused with NOT_FOUND. The Webhooks screen and sidebar entry are hidden. Tables and rows stay. Tested in `test/modules/settings/settings/server/module-switches.test.ts` and `e2e/tests/modules.spec.ts`. Paused (decision 0003 point 20.6, `kernel/modules/fault-boundary.ts`): after repeated failures SHADE pauses it; the same gates stop its background work, and `moduleOn` answers UNAVAILABLE (503) instead of NOT_FOUND until an admin resumes it.

## Tests

- Decision 0018 point 13: `shade/test/modules/webhooks/webhooks/server/webhooks.test.ts` (a delivery waits while its host's breaker is
  open: queued, not counted, nothing in the error log or the module's health).

- `shade/test/modules/webhooks/webhooks/server/events.test.ts` (Postgres): a listener hears an event after the sender's change
  commits, as itself, with the sender's data only (not one that rolled back, not one it does not listen to); it is
  quiet while off; past its last try it is in the error log as its own; a listener of its own events, one without the
  capability, and odd listeners are refused.

- `webhooks.test.ts` also: a try cut off and claimed again, finishing late, does not overwrite the second try's `delivered`.
- `shade/test/modules/webhooks/webhooks/server/signing.test.ts`: the Standard Webhooks spec's own example signature; a secret of
  32 random bytes; each try's id, timestamp and signature.
- `shade/test/modules/webhooks/webhooks/server/webhooks.test.ts` (Postgres): the events of the modules that are on, addresses only
  for admins, https and known events only; a secret shown once and sealed, changes audited; an event sent with its
  change (none when it rolls back), only from a module's own context with the capability (a failing check tried
  again), signed so the receiver's
  check passes, logged as delivered; six tries, failed after the last, counted for the module's health, sent again;
  never into the server's own network; deliveries that name a person found and erased, and gone with their address.
- `shade/test/modules/packages/packages/server/health.test.ts`, `shade/test/kernel/modules/capabilities.test.ts`: the health
  problem and the capability's parameters.
- `e2e/tests/webhooks.spec.ts`: an address added for `event-probe.lead.received` (core's fixture module sends it for
  each lead it takes), its secret shown once, axe; a lead's event tried six times at a host that doesn't
  exist, shown as not delivered with why, sent again; the address removed.
- The shop's events: `shade-plugin-commerce` `test/server/service.test.ts`, "tells other systems about its orders".

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- What the receiver gets: a `POST` with a JSON body `{ "type": "commerce.order.paid", "timestamp": "…", "data": { … }
  }` (the event, when it happened and what the plugin sent), with the Standard Webhooks headers `webhook-id` (the
  message's id, the same on every try), `webhook-timestamp` (when this try was sent, in seconds) and
  `webhook-signature` (`v1,` and the signature of the id, the timestamp and the body with the address's secret). An
  answer from 200 to 299 counts as delivered. The admin screen is at `/webhooks`.
- The shop's events: `order.created`, `order.paid`, `order.cancelled` (also a payment that failed or expired) and
  `order.refunded`, optional.
