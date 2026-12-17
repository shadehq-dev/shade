# Realtime: updates and sockets

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Realtime (decision 0002 point 9.1) is one part and one capability with two channels:
updates (server-sent events that say "ask again") and sockets (a trusted module's two-way connections). How it works, and
its rules: [Realtime](https://docs.shadehq.dev/developers/realtime) in the developer docs (its last section is the sockets of decision 0014 point 15).

## Code

- `shade/kernel/modules/define.ts`: `ModuleRoute.realtime`, `REALTIME_TOPIC` and `routeRealtimeProblems` (the loader refuses
  `realtime` on session or token routes, on other methods, without an `answer` or with a `cache`).
- `shade/kernel/modules/capabilities/lines.ts`: the `realtime` capability's lines are the routes with `realtime` (`GET /order-status`);
  `modules/realtime/realtime/server/manifest.ts` registers it, for both kinds of module (decision 0011 point 21), may be optional. An
  untrusted module's public GET route names its topic (`realtime: 'order:{id}'`) and it
  sends updates through the bridge (`realtime.send`; the `shade` module's `shade.realtime.send`); the controller streams a route that answers a whole Response, as the sandbox's do.
- `shade/modules/realtime/realtime/server/updates.ts` (the `realtime` module): `sendRealtimeUpdate(ctx, topic)`: only from the context SHADE gave
  the module's code (FORBIDDEN otherwise), with the `realtime` capability, a topic of the allowed letters (VALIDATION
  otherwise); fire and forget through `announce`. `realtimeChannel(plugin, topic)` names the channel.
- `apps/api/src/http/realtime.ts`: `wantsRealtimeUpdates` and `realtimeStream` (Hono's `streamSSE`: a `ready` event with
  `retry: 5000`, then `changed` events). `apps/api/src/http/controllers/modules.ts` streams instead of answering when a
  realtime route is asked for `text/event-stream` and its module's optional `realtime` capability is not skipped.
- On the website module's pages (the website editor's packages, which core doesn't use): `@shadestack/tree`
  (`events.ts`): `repeat.realtime` on a `callRoute` action, and the `socket` state with the actions `listenSocket` and `sendSocket` (decision 0014 point 15.6, `render/src/socket.ts` the reconnecting client, loaded as a chunk of its own; `findVisitorSocket` in `sockets.ts` is what `validateTree`'s `visitorSockets` takes; tests shade-frontend's `packages/render/test/socket.test.ts`, shade-frontend's `packages/tree/test/events.test.ts`). `@shadestack/render` (`island.ts`): `IslandOptions.listen`, by
  default `listenForChanges` (also in `@shadestack/render/island`). A frontend of its own listens with
  `text/event-stream` on the same route.
- The module SDK's server entry exports `sendRealtimeUpdate`.
- How a route names its topic (decision 0014 point 11): `realtime: request => 'order:<id>'` on a public or account `GET`
  route; a client island's repeating call with `repeat.realtime` asks the route's address for `text/event-stream`, and
  still asks every 30 seconds (`every`). An update is a `changed` event on the channel `realtime:<plugin>:<topic>`
  between containers.

### Team members' screens

- Its first user is the entry editor's "who else has this open" (`modules/content/entries/README.md`, "Who else has an entry
  open"): the same kind of server-sent stream for the admin's session, on a team topic (`team:<topic>`, a
  `ShadeChannel`), under this feature's switch.

### Sockets (decision 0014 point 15)

- `shade/modules/realtime/realtime/server/sockets.ts`: the manifest part's types (`ModuleSocket`, `SocketMessage`, `SocketConnection`,
  `SocketRequest`), `SOCKET_LIMITS` and `SOCKET_CLOSE` (the close codes), `realtimeProblems` and `socketLines` (the load check of the
  part `realtime: { sockets }` and the consent's lines), `socketsOf`, `matchSocket`, `socketEnvelope` and `sendRealtimeMessage` (a message to a topic's connections in every
  container, on the channel `socket:<plugin>:<topic>`, whose messages carry `data`; in a transaction once it commits). `manifest.ts` registers the part
  `realtime` beside the capability, whose `untrusted` limits refuse sockets to untrusted modules (updates are theirs too). No Node import.
- `shade/modules/realtime/realtime/server/event-topics.ts`: the part's `events` (decision 0014): `{ '<event>': event => topic }`
  maps catalog events to the module's topics; each is an immediate subscription that tells the topic's pages it
  changed right after the commit (`subscribeEventTopics`, `forgetEventTopics`). Each is a consent line, "updates on
  <event>". Tested in `shade/test/features/events/server/adapters.test.ts`.
- `apps/api/src/http/controllers/sockets.ts`: `socketUpgrade`, the checks before a connection opens, answered inside the
  API's own app: 204 and an admission, or the refusal's ordinary answer.
- `apps/api/src/http/sockets.ts`: the only place that imports `ws` (`noServer`, no compression, 64 KB frames):
  `attachSockets` turns the server's `upgrade` event into a request of the app, runs an admitted connection (message
  schema per type, 20 a second, one handler at a time, pings, 30 minutes, a check every 15 seconds that the module, the
  feature, the user's session and ability still allow it) and `endSockets` (on shutdown). Wired in `apps/api/src/server.ts`
  for the roles that serve visitors.
- The manifest part (decision 0014 point 15.1): `realtime: { sockets }` (was the part `sockets`), each socket with `path`,
  `auth`, `rateLimit`, `messages`, `maxMessagesPerSecond`, `maxConnectionsPerAddress`, `topics` and `message`; its auth
  `'public'`, `'account'` or `{ account: '<ability>' }`, the ability one of the module's own roles (a required module's
  `<plugin>:<ability>` is not offered). Served at `/api/v1/account/<plugin>/…`; a consent line reads
  `socket /rooms/:room (account: chat.talk)`.
- The upgrade's checks in order (point 15.2), each with its answer: the socket, module, `realtime` feature and capability
  (404); the page's `Origin` against the site's origin and Settings → Other frontends (403, none sent too); the rate
  limits as an account route's (429); the `shade_account.*` cookie's account, its ability and the module's `topics`
  (401, 403, or the module's own error); this address's open connections (429); the Redis subscriptions (503). The
  `Sec-Fetch-Site: cross-site` check of account routes applies too.
- Close codes (points 15.3 and 15.5, `SOCKET_CLOSE`): binary 1003; JSON that is not `{ type, data }` or whose data does
  not fit 1007; an unknown type or too many messages a second 1008; a frame over 64 KB 1009; a handler's error other than
  a `ShadeError` 1011 (the `ShadeError` goes back as an `error` message; the other to the error log, `scope: 'socket'`);
  30 minutes up or the container stopping 1001; over 1 MB unsent 1013; the module, feature or capability off 4404; the
  session or ability gone 4403.
- Sending (point 15.4): `sendRealtimeMessage(ctx, topic, type, data)` (was `sendSocketMessage`), a topic being a room or
  one account (`account:<id>`); the messages port's optional `data`, for these channels only, holds up to 66,000
  characters. The handler runs per message as the module's own actor with `message.account` and its roles as they are
  now (`forModule`, `bindRequestAccount`). In `inTransaction` it publishes once the transaction commits; without Redis
  it fails with UNAVAILABLE before the change.
- Metrics (point 15.5): `shade_socket_connections_open`, `shade_socket_closes_total{reason}` and
  `shade_socket_messages_total{direction}`.
- The islands (point 15.6): `@shadestack/render/island`, its socket code in a chunk of its own (`socket.ts`). The `socket`
  state is `{ status, count, type }`, `status` one of `connecting`, `open`, `closed` or `failed`. `listenSocket` (a
  `load` action) names the module, the socket's declared path (`/rooms/:room`, its `:params` by expressions) and the
  state, with `then` (up to 4 actions); `sendSocket` sends `{ type, data }`. It does not reconnect after the closes
  1000, 1003, 1007, 1008, 1009, 4403 and 4404, and ends on the island's `stop`.
- `apps/api/src/routes/account.ts` sends an upgrade to `socketUpgrade`; `plugins.ts` shares `signedInAccount` and
  `requireAccountAbility` with it.
- The switch: off, the realtime feature refuses upgrades (404) and closes open connections within 15 seconds (4404).

## The switch

Switchable (`switch: true` in `shade/exports/modules.ts`): an admin switches it off under Settings, Modules (decision 0003 point 20.5, `modules/settings/settings/server/module-switches.ts`, `kernel/module-switch.ts`). Off: A realtime route asked for `text/event-stream` answers as usual instead of streaming (`apps/api/src/http/controllers/modules.ts`), and `sendRealtimeUpdate` is refused with NOT_FOUND (`CapabilityDefinition.feature`). Tables and rows stay. Tested in `test/modules/settings/settings/server/module-switches.test.ts` and `e2e/tests/modules.spec.ts`.

## Tests

- `apps/api/test/http/sockets.test.ts` (Postgres, Redis in memory, a real server and WebSocket clients): the refusals
  before opening, topics and handlers as the visitor, invalid messages, limits, each way a connection ends.
- `shade/test/modules/realtime/realtime/server/sockets.test.ts`: the manifest part's checks, its consent lines, an untrusted module
  or package with sockets refused, the message envelope.
- `apps/api/test/redis/driver.test.ts`: a socket topic's data crosses Redis.
- `shade/test/kernel/modules/capabilities.test.ts`, `shade/test/modules/packages/packages/shared/packages.test.ts` and
  `untrusted.test.ts`: a declaration, a signed package and a sandbox package that name `live` are refused as unknown.

- `apps/api/test/http/realtime.test.ts` (Postgres, Redis in memory): a topic's updates reach whoever may read the
  route, after it ran, and only that topic's; no stream for a refused call or a user route without a user; the answer
  as usual while the optional capability is off; at most 10 streams per address; `sendRealtimeUpdate` only from a
  module's own context with a topic of the allowed letters.
- `shade/test/kernel/modules/loader.test.ts`: which routes may have realtime updates, and the capability's lines.
- shade-frontend's `packages/render/test/island.test.ts`: a realtime repeating call asks again at once, skips the scheduled call, and stops
  listening when it is done or fails.
- The shop: `shade-plugin-commerce` `test/server/service.test.ts` ("tells the pages that show an order's status when it
  changes") and `e2e/site/shop.spec.ts` ("the order page shows the payment as soon as it comes in"), with the fake
  Mollie's **Betalen, later bevestigd** button, which pays two seconds after the customer is back.
