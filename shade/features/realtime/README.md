# Realtime: updates and sockets

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Realtime (decision 0049 point 9.1, was `live` until 15 November 2026) is one part and one capability with two channels:
updates (server-sent events that say "ask again") and sockets (a trusted plugin's two-way connections). How it works, and
its rules: [Realtime](https://docs.shadehq.dev/developers/realtime) in the developer docs (its last section is the sockets of decision 0011 point 21).

## Code

- `shade/kernel/plugins/define.ts`: `PluginRoute.realtime`, `REALTIME_TOPIC` and `routeRealtimeProblems` (the loader refuses
  `realtime` on session or token routes, on other methods, without an `answer` or with a `cache`).
- `shade/kernel/plugins/capabilities/lines.ts`: the `realtime` capability's lines are the routes with `realtime` (`GET /order-status`);
  `features/realtime/server/manifest.ts` registers it, for both kinds of plugin (decision 0008 point 12), may be optional. An
  untrusted plugin's public GET route names its topic (`realtime: 'order:{id}'`; a package's `live` is read as it) and it
  sends updates through the bridge (`realtime.send`; the `shade` module's `shade.realtime.send`, and `shade.live.send` for
  packages built before the rename); the controller streams a route that answers a whole Response, as the sandbox's do.
- `shade/features/realtime/server/updates.ts` (foundation): `sendRealtimeUpdate(ctx, topic)`: only from the context SHADE gave
  the plugin's code (FORBIDDEN otherwise), with the `realtime` capability, a topic of the allowed letters (VALIDATION
  otherwise); fire and forget through `announce`. `realtimeChannel(plugin, topic)` names the channel.
- `apps/api/src/http/realtime.ts`: `wantsRealtimeUpdates` and `realtimeStream` (Hono's `streamSSE`: a `ready` event with
  `retry: 5000`, then `changed` events). `apps/api/src/http/controllers/plugins.ts` streams instead of answering when a
  realtime route is asked for `text/event-stream` and its plugin's optional `realtime` capability is not skipped.
- On the website plugin's pages (the website editor's packages, which core doesn't use): `@shadestack/tree`
  (`events.ts`): `repeat.realtime` on a `callRoute` action (a stored tree's `repeat.live` is read as it: `repeatsRealtime`). `@shadestack/render` (`island.ts`): `IslandOptions.listen`, by
  default `listenForChanges` (also in `@shadestack/render/island`). A frontend of its own listens with
  `text/event-stream` on the same route.
- The plugin SDK's server entry exports `sendRealtimeUpdate`.

### Team members' screens

- Its first user is the entry editor's "who else has this open" (`features/entries/README.md`, "Who else has an entry
  open"): the same kind of server-sent stream for the admin's session, on a team topic (`team:<topic>`, a
  `ShadeChannel`), under this feature's switch.

### Sockets (decision 0011 point 21)

- `shade/features/realtime/server/sockets.ts`: the manifest part's types (`PluginSocket`, `SocketMessage`, `SocketConnection`,
  `SocketRequest`), `SOCKET_LIMITS` and `SOCKET_CLOSE` (the close codes), `realtimeProblems` and `socketLines` (the load check of the
  part `realtime: { sockets }` and the consent's lines), `socketsOf`, `matchSocket`, `socketEnvelope` and `sendRealtimeMessage` (a message to a topic's connections in every
  container, on the channel `socket:<plugin>:<topic>`, whose messages carry `data`; in a transaction once it commits). `manifest.ts` registers the part
  `realtime` beside the capability, whose `untrusted` limits refuse sockets to untrusted plugins (updates are theirs too). No Node import.
- `shade/features/realtime/server/event-topics.ts`: the part's `events` (decision 0051): `{ '<event>': event => topic }`
  maps catalog events to the plugin's topics; each is an immediate subscription that tells the topic's pages it
  changed right after the commit (`subscribeEventTopics`, `forgetEventTopics`). Each is a consent line, "updates on
  <event>". Tested in `shade/test/features/events/server/adapters.test.ts`.
- `apps/api/src/http/controllers/sockets.ts`: `socketUpgrade`, the checks before a connection opens, answered inside the
  API's own app: 204 and an admission, or the refusal's ordinary answer.
- `apps/api/src/http/sockets.ts`: the only place that imports `ws` (`noServer`, no compression, 64 KB frames):
  `attachSockets` turns the server's `upgrade` event into a request of the app, runs an admitted connection (message
  schema per type, 20 a second, one handler at a time, pings, 30 minutes, a check every 15 seconds that the plugin, the
  feature, the user's session and ability still allow it) and `endSockets` (on shutdown). Wired in `apps/api/src/server.ts`
  for the roles that serve visitors.
- `apps/api/src/routes/user.ts` sends an upgrade to `socketUpgrade`; `plugins.ts` shares `signedInUser` and
  `requireUserAbility` with it.
- The switch: off, the realtime feature refuses upgrades (404) and closes open connections within 15 seconds (4404).

### Stored names

- `kernel/plugins/capabilities/types.ts`: `CAPABILITY_ALIASES` and `withCapabilityAliases`, read wherever a declaration
  comes in (`resolveCapabilities`, `capabilityDeclarationProblems`, the package schemas in `plugin-manager/shared`), so a
  package signed with `capabilities.live` keeps its signature and runs.
- Migration 0060 moves the feature switch row, the capability states and untrusted plugins' stored manifests; past audit
  rows keep `live` (`shade/test/migrations/realtime-migration.test.ts`).

## The switch

Optional (`optional: true` in `feature.ts`): an admin switches it off under Settings, Features (decision 0004 point 20.5, `features/settings/server/features.ts`, `kernel/features.ts`). Off: A realtime route asked for `text/event-stream` answers as usual instead of streaming (`apps/api/src/http/controllers/plugins.ts`), and `sendRealtimeUpdate` is refused with NOT_FOUND (`CapabilityDefinition.feature`). Tables and rows stay. Tested in `test/features/settings/server/features.test.ts` and `e2e/tests/features.spec.ts`.

## Tests

- `apps/api/test/http/sockets.test.ts` (Postgres, Redis in memory, a real server and WebSocket clients): the refusals
  before opening, topics and handlers as the visitor, invalid messages, limits, each way a connection ends.
- `shade/test/features/realtime/server/sockets.test.ts`: the manifest part's checks, its consent lines, an untrusted plugin
  or package with sockets refused, the message envelope.
- `apps/api/test/redis/driver.test.ts`: a socket topic's data crosses Redis.
- `shade/test/kernel/plugins/capabilities.test.ts`, `shade/test/features/plugin-manager/shared/packages.test.ts` and
  `untrusted.test.ts`: a declaration, a signed package and a sandbox package with `live` read as `realtime`.

- `apps/api/test/http/realtime.test.ts` (Postgres, Redis in memory): a topic's updates reach whoever may read the
  route, after it ran, and only that topic's; no stream for a refused call or a user route without a user; the answer
  as usual while the optional capability is off; at most 10 streams per address; `sendRealtimeUpdate` only from a
  plugin's own context with a topic of the allowed letters.
- `shade/test/kernel/plugins/loader.test.ts`: which routes may have realtime updates, and the capability's lines.
- `packages/render/test/island.test.ts`: a realtime repeating call asks again at once, a stored `repeat.live` is read as `realtime`, skips the scheduled call, and stops
  listening when it is done or fails.
- The shop: `shade-plugin-commerce` `test/server/service.test.ts` ("tells the pages that show an order's status when it
  changes") and `e2e/site/shop.spec.ts` ("the order page shows the payment as soon as it comes in"), with the fake
  Mollie's **Betalen, later bevestigd** button, which pays two seconds after the customer is back.
