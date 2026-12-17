# Channels

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The team's chats modules' messages go to (decision 0013): a Slack or Discord channel, a Matrix room, or a generic
webhook. Core owns the transport; a module owns its message. The `channels` module is a switched module (`always: false` in `shade/exports/modules.ts`) that has no switch yet:
it can't be switched off from Settings until its routes, schedules and queues are gated by one.

## Code

- `shared/channels.ts`: `ChannelInput` and `UpdateChannelInput` (by `transport`: `slack` and `discord` take the
  incoming webhook's `url`, `matrix` its `server`, `room` and `token`, `webhook` a `url`; a change keeps a secret it
  leaves out, and its transport), `ChannelMessage` (the module's message: `layout` `compact` or `detailed`, `title`,
  `text`, `status` `info`/`success`/`warning`/`danger`, up to 10 `fields`, up to 5 `sections`, one `link`), and the
  types `Channel`, `ChannelCreated`, `ChannelKind`, `ChannelDelivery`, `ChannelDeliveryPage`.
- `shared/capability.ts`: `ChannelsParamsSchema`, the capability's `{ kinds: { <kind>: '<what it is about>' } }` (1 to
  20 kinds), each a line of the consent (`server/manifest.ts`). Trusted modules only.
- `server/channels.sql.ts`: `channels` (name, transport, `target`: what is not secret, kinds, `secret_sealed`,
  enabled, created_by, created_at, updated_at) and `channel_deliveries` (channel → on delete cascade, module, kind,
  message, status, attempts, response_status, error, created_at, at).
- `server/channels.ts`:
  - `listChannelKinds`, `listChannels`, `createChannel` (the secret sealed: a Slack or Discord address, a Matrix token,
    or a new `whsec_…` signing secret for a webhook, given back once), `updateChannel` (locks the row; CONFLICT
    `common.errors.changedMeanwhile` against `baseUpdatedAt`; VALIDATION `channels.errors.transportStays`),
    `deleteChannel`, `sendTestMessage` (to a channel that is off too), `listChannelDeliveries`,
    `resendChannelDelivery` (only a `failed` one): all `packages.manage`, audited `channels.create`, `channels.update`,
    `channels.delete`, `channels.test` and `channels.resend`. A kind no module that is on declares is VALIDATION.
  - `sendChannelMessage(ctx, kind, message)` (the SDK's, experimental): only from a module's own context with the
    `channels` capability and `kind` in it; one `queued` delivery per channel that is on and takes `<plugin>.<kind>`,
    in the caller's transaction, and a job of `channels.deliver` for each. Answers `{ channels }`, how many.
  - `channelQueue` (`channels.deliver`, core's queue): each try claims its delivery (`shade/kernel/deliveries.ts`, the
    delivery machine webhooks use too: `claimDelivery`, `settleTry`, `giveUpDelivery`, `deliveryPage`), draws the message for its chat
    (`requestFor`) and sends it with `postWebhook` (breaker owner `channels`; https only, public addresses only, no
    redirects; Matrix by PUT with the delivery's id as the transaction id and the token as a Bearer). A failed try goes
    back to `queued`, the last (`CHANNEL_RETRIES` 5 after the first, `CHANNEL_BACKOFF_MS` a minute) to `failed`, in
    the error log (`package:<name>`, scope `channels.deliver`). A channel switched off fails its waiting deliveries,
    test messages aside.
  - `setChannelSeams` replaces the network (tests).
- `server/format.ts`: `slackBody` (blocks; the status as an attachment's colour), `discordBody` (one embed;
  `allowed_mentions` parses nobody), `matrixBody` (`m.notice` with plain text and HTML) and `webhookBody` (`{ type,
  timestamp, data }`, signed with the webhooks part's Standard Webhooks headers). Every part is escaped for its chat.
- `server/kept-data.ts`: privacy finds and erases the deliveries whose message names an address
  (`channel-deliveries`), and retention purges the log (30 days by default, at least 7).
- `server/secrets-rotation.ts`: `countOldChannelSecrets` and `resealChannelSecrets` for `rotate-secrets`.
- The admin screen: `admin/pages/channels.vue` (Settings, Connections, Channels), texts under `channels.*`. Its delivery log, status cells,
  copying a secret, reloading the form and removing a channel are the admin's `useDeliveryLog`
  (`apps/admin/app/composables/useDeliveryLog.ts`), shared with Webhooks.
- API (`apps/api/src/http/controllers/channels.ts`, mounted at `/api/channels`): `GET /kinds`, `GET /`, `POST /`,
  `PUT /:id`, `DELETE /:id`, `POST /:id/test`, `GET /:id/deliveries?page=`,
  `POST /:id/deliveries/:delivery/resend`.

## Tests

- `shade/test/modules/channels/channels/server/channels.test.ts` (Postgres): the kinds of the modules that are on, channels
  for admins only, https and known kinds only; secrets sealed and never shown, a webhook's secret once, a change that
  keeps a token, the transport that stays, a stale form refused, audits; a module's message only from its own context
  with a declared kind, not when its change rolls back, to each channel that is on and takes it, drawn and escaped for
  Slack, Discord and Matrix, signed for a webhook; the compact layout; six tries, failed, sent again; a test message
  to a channel that is off; never into the server's own network; messages that name a person found and erased, and
  gone with their channel.
- `e2e/tests/channels.spec.ts`: a channel added for a module's kind, a test message tried at a host that does not
  exist and shown as not delivered with why, the channel removed; axe.
- The forms module's message: `shade-plugin-forms` `test/server/submit.test.ts`.
