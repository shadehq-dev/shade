# Webhooks

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Webhooks](https://docs.shadehq.dev/guide/services/webhooks) in the docs is made of in the code, and its tests.

## Code

- `shade/features/webhooks/shared/webhooks.ts`: `WebhookEndpointInput` (an https `url`, 1 to 100 `events` as
  `<plugin>.<event>`, `description`, `enabled`) and the types `WebhookEvent`, `WebhookEndpoint`,
  `WebhookEndpointCreated` (with the `secret`, once), `WebhookDelivery`, `WebhookDeliveryPage`.
- `shade/features/webhooks/server/webhooks.ts` (foundation, decision 0010 point 20):
  - `listWebhookEvents`, `listWebhookEndpoints`, `createWebhookEndpoint` (a new `whsec_…` secret sealed with the
    vault, given back once), `updateWebhookEndpoint` (locks the row; `baseUpdatedAt`, the `updatedAt` the form
    loaded, refuses a change over a newer one with CONFLICT `common.errors.changedMeanwhile`; NOT_FOUND once it is
    removed), `deleteWebhookEndpoint`, `listWebhookDeliveries` and
    `resendWebhookDelivery` (only a `failed` one: back to `queued` with a new job; CONFLICT otherwise), all
    `plugins.manage`, audited `webhooks.create`, `webhooks.update`, `webhooks.delete` and `webhooks.resend`. An
    event no plugin that is on declares is VALIDATION.
  - `sendWebhookEvent(ctx, event, data)`: the plugin is the one core made `ctx` for (`pluginOfContext`; FORBIDDEN for
    core's own contexts), with the `webhooks` capability (`requireCapability`) declaring `event`. Declared optional
    and skipped, it sends nothing and answers 0, so the plugin's code needs no check of its own. One `queued` row per
    enabled address that takes `<plugin>.<event>`, and a job of `webhooks.deliver` for each (`enqueue`), in `ctx.db`:
    the change's transaction, from `inTransaction`. The worker is woken once it commits (`afterCommit`); on a
    transaction opened by hand it refuses.
  - Each try records its outcome through `shade/kernel/deliveries.ts` (`settleDelivery(db, table, key, set, { status?, attempts? })`: a try settles its delivery only while the row is still in the claim it made, `sending` and its `attempts`; true or false), so a try cut off and claimed again that finishes late changes nothing. Tested on its own in `shade/test/kernel/deliveries.test.ts`.
  - `webhookQueue` (`webhooks.deliver`, core's queue): each try claims its delivery (`queued` → `sending`), signs the
    message and sends it with `postWebhook` (breaker owner `webhooks`, decision 0019 point 13: while the address's host has its
    breaker open nothing is sent, the delivery goes back to `queued` with its try not counted and the job waits;
    `kernel/post-webhook.ts`, with a `body`, `headers` and the redirect wording
    `webhookRedirectMessage` of `kernel/webhook-addresses.ts`: a redirect is never followed, and says where it points in a webhook's words); a failed
    try goes back to `queued`, the last (`WEBHOOK_RETRIES` 5 after the first, `WEBHOOK_BACKOFF_MS` a minute) to
    `failed`, in the error log (`plugin:<name>`, scope `webhooks.deliver`). An address switched off fails its waiting
    deliveries.
  - `failedWebhooksOf(db, plugin)`: the plugin's health counts them (`features/plugin-manager/server/health.ts`).
  - `setWebhookSeams` replaces the network (tests).
- `shade/features/webhooks/server/signing.ts`: `generateWebhookSecret`, `signWebhook(secret, id, timestamp, body)`
  (`v1,` and the base64 HMAC-SHA256 of `<id>.<timestamp>.<body>`) and `webhookHeaders`, the Standard Webhooks spec.
- `shade/features/webhooks/server/kept-data.ts`: privacy finds and erases the deliveries whose message names an
  address (`webhook-deliveries`), and retention purges the log (30 days by default, at least 7).
- `shade/features/webhooks/server/webhooks.sql.ts`: `webhook_endpoints` (url, events, description, `secret_sealed`,
  enabled, created_by, created_at, updated_at) and `webhook_deliveries` (endpoint → on delete cascade, plugin, event,
  payload, status, attempts, response_status, error, created_at, at); migration `0023_webhooks`.
- The capability (`features/plugin-manager`): `webhooks: { events: { 'order.paid': 'What it means' } }`, at least one
  event; each event is a line of the consent, so a new one asks again.
- The admin screen: `shade/features/webhooks/admin/pages/webhooks.vue`, texts under `webhooks.*`.
- API (`apps/api/src/http/controllers/webhooks.ts`, mounted at `/api/webhooks`):
  - `GET /api/webhooks/events`, `GET /api/webhooks`, `POST /api/webhooks`, `PUT /api/webhooks/:id`,
    `DELETE /api/webhooks/:id`
  - `GET /api/webhooks/:id/deliveries?page=`, `POST /api/webhooks/:id/deliveries/:delivery/resend`
- The plugin SDK's server entry exports `sendWebhookEvent`, and the types `PluginEvent` and `PluginEventListener`.
- Events between plugins (decision 0010 point 27), `shade/features/webhooks/server/events.ts`: the manifest part `on`
  (`{ '<sender>.<event>': (ctx, event) => … }`; never the plugin's own events; trusted plugins only), the `subscribe`
  capability (a line `hears <event>` per event, may be optional) and the queue `events.deliver` (`EVENT_RETRIES` 5
  after the first, `EVENT_BACKOFF_MS` a minute, 30 seconds a try). `sendWebhookEvent` writes one job per listener
  (`queueEvent`) with the deliveries, in the same transaction, and wakes the worker once it commits if there is any.
  A listener runs as itself (`asPlugin`) with `{ name, plugin, data, at }`; off, without the capability or gone, it
  hears nothing; past its tries it is in the error log (`plugin:<listener>`, scope `events`).

## The switch

Optional (`optional: true` in `feature.ts`): an admin switches it off under Settings, Features (decision 0004 point 20.5, `features/settings/server/features.ts`, `kernel/features.ts`). Off: `featureOn('webhooks')` heads the `/api/webhooks` group (404); the queues `webhooks.deliver` and `events.deliver` carry `feature: 'webhooks'`, so deliveries wait; a plugin's call into the `webhooks` and `events` capabilities is refused with NOT_FOUND. The Webhooks screen and sidebar entry are hidden. Tables and rows stay. Tested in `test/features/settings/server/features.test.ts` and `e2e/tests/features.spec.ts`. Paused (decision 0004 point 20.6, `features/plugin-manager/server/feature-health.ts`): after repeated failures SHADE pauses it; the same gates stop its background work, and `featureOn` answers UNAVAILABLE (503) instead of NOT_FOUND until an admin resumes it.

## Tests

- Decision 0019 point 13: `shade/test/features/webhooks/server/webhooks.test.ts` (a delivery waits while its host's breaker is
  open: queued, not counted, nothing in the error log or the plugin's health).

- `shade/test/features/webhooks/server/events.test.ts` (Postgres): a listener hears an event after the sender's change
  commits, as itself, with the sender's data only (not one that rolled back, not one it does not listen to); it is
  quiet while off; past its last try it is in the error log as its own; a listener of its own events, one without the
  capability, and odd listeners are refused.

- `webhooks.test.ts` also: a try cut off and claimed again, finishing late, does not overwrite the second try's `delivered`.
- `shade/test/features/webhooks/server/signing.test.ts`: the Standard Webhooks spec's own example signature; a secret of
  32 random bytes; each try's id, timestamp and signature.
- `shade/test/features/webhooks/server/webhooks.test.ts` (Postgres): the events of the plugins that are on, addresses only
  for admins, https and known events only; a secret shown once and sealed, changes audited; an event sent with its
  change (none when it rolls back), only from a plugin's own context with the capability, signed so the receiver's
  check passes, logged as delivered; six tries, failed after the last, counted for the plugin's health, sent again;
  never into the server's own network; deliveries that name a person found and erased, and gone with their address.
- `shade/test/features/plugin-manager/server/health.test.ts`, `shade/test/kernel/plugins/capabilities.test.ts`: the health
  problem and the capability's parameters.
- `e2e/tests/webhooks.spec.ts`: an address added for `lead-probe.lead.received` (core's fixture plugin sends it for
  each submission it takes), its secret shown once, axe; a submission's event tried six times at a host that doesn't
  exist, shown as not delivered with why, sent again; the address removed.
- The shop's events: `shade-plugin-commerce` `test/server/service.test.ts`, "tells other systems about its orders".

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- What the receiver gets: a `POST` with a JSON body `{ "type": "commerce.order.paid", "timestamp": "…", "data": { … }
  }` (the event, when it happened and what the plugin sent), with the Standard Webhooks headers `webhook-id` (the
  message's id, the same on every try), `webhook-timestamp` (when this try was sent, in seconds) and
  `webhook-signature` (`v1,` and the signature of the id, the timestamp and the body with the address's secret). An
  answer from 200 to 299 counts as delivered. The admin screen is at `/webhooks`.
