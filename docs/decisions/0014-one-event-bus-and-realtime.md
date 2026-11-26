# 0014 — One event bus, and realtime

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except live updates on team members' screens (point 11), listeners in untrusted plugins (point 12) and the islands' action and state for a socket (point 15.6). The event bus (points 1 to 9) was built in batch P2b, 16 November 2026, its forms and payments adapters on 18 November 2026. Changes: [history](history/0014.md).

## Context
"Something happened" travels on nine separate fan-outs today (read in the code on 15 November 2026), with the queue,
`afterCommit` and Redis pub/sub as their transports:
- **Core events** (`kernel/events.ts`): only entries emit (`entry.saved`, `.published`, `.unpublished`, `.deleted`,
  full entry); four core listeners (presence, path moves, review withdrawal, the search index). In process, after
  commit, awaited, at most once: a crash after the commit loses them.
- **Plugin hooks** (`kernel/hooks.ts`): nine hooks, fired after commit in the request, each plugin under `forPlugin`
  (the caller's rights), at most once, no retry. `onErrorReported` is not awaited.
- **Hooks to untrusted plugins**: four of the nine, ids only, a local HTTP call to the sandbox.
- **Plugin events `on`** (`features/webhooks/server/events.ts`): declared in the sender's `webhooks` capability, one
  outbox job per listener in the sender's transaction, at least once, five retries, no delivery log.
- **Outgoing webhooks** (`features/webhooks`): the same declared events, one delivery row and job per endpoint in the
  transaction, signed, logged, resendable. Core sends none of its own events.
- **announce/follow** (`kernel/coordination/follow.ts`): "re-read Postgres" signals between containers on nine channels,
  best effort with a 60-second re-read.
- **Realtime** updates and sockets (`features/realtime`): after commit, Redis pub/sub to browsers, at most once.
- **Media files deleted** (`onMediaFilesDeleted`) and **maintenance changes** (`onMaintenanceChange`): in-process
  listener sets of their own.

Single-purpose deliveries ride beside them: form deliveries (gone with core's forms), payments' `onStatus` (retried by the provider; gone with E2), the
rebuild trigger's in-memory debounce, purges, cache tag clearing, `onEnable`/`onDisable`, the error forwarder.

Gaps that follow from this: core events and hooks are lost on a crash; the search index job is queued after the commit,
not in it; plugin events have no delivery log while webhooks and forms do; trusted listeners get full entries and the
sandbox ids, decided per path; a plugin cannot offer its events to both other plugins and a webhook without two
declarations of meaning, and core cannot offer its own events to webhooks at all.

## Decision
1. **One event shape.** An event is `{ id, name, source, subject, at, causedBy, requestId, data }`: `name` is
   `<source>.<thing>.<verb>` (`entries.entry.published`, `commerce.order.paid`), `source` a core feature or plugin,
   `subject` what it is about (`{ type, id }`), `causedBy` the principal of [0010](0010-permissions.md) point
   1, `id` unique and the idempotency key for every subscriber.
2. **A catalog of events.** Every event is declared once, where its source lives (a core feature's `events.ts`, a
   plugin's new manifest part `emits`, replacing the event map of the `webhooks` capability, which was read as `emits`
   until batch K2 removed it): its payload schema and which **views** it offers: `full` (core and trusted plugins), `ids` (untrusted plugins: subject and ids only) and
   `external` (webhooks: a declared public shape; personal data only when the event says so and the endpoint is
   shown it on the consent). A subscriber gets the richest view its kind allows and nothing more. A view may be built
   from the stored data when it is delivered: an entry event stores the version it is about, never the entry (point
   8), and its `full` view reads that version, so a subscriber that runs later still gets what was saved then.
3. **Emitting is writing, in the transaction.** `emitEvent(ctx, name, subject, data)`, with `ctx` on the change's
   transaction, writes the event in that transaction (the table `events`; its durable deliveries are jobs of the
   outbox, point 4). An event exists exactly when its change committed. Emitting outside a transaction is refused.
   Several events of one change are written together with `emitEvents` (one statement for the events, two for each
   durable subscriber's deliveries), each still checked, delivered and heard on its own.
   It takes the context, not the transaction alone as `enqueue` does: the event names who caused it, its request and
   its parent event, and a plugin may emit only its own (`emit(ctx, 'order.paid', subject, data)`, as
   `<plugin>.order.paid`).
4. **Two kinds of delivery, chosen per subscription:**
   - **durable**: from the outbox, on the queue, at least once, retried with backoff, recorded per subscriber (outcome,
     tries, last error; resend for admins), each subscriber idempotent on `id`. For whatever must not be lost: the
     search index, path moves, review withdrawal, plugin hooks, plugin events, webhooks, purges.
   - **immediate**: in the emitting process right after commit, at most once, for cheap effects whose loss a
     reconcile repairs and that must happen before the answer: cache tag clearing (its owed epoch already repairs it),
     team presence, realtime "ask again". An immediate subscription names its repair, or it is refused.

   No subscription runs inside the transaction; checks that must block a change stay save, publish and field checks.
   As built: a durable delivery is a job of the subscriber's queue (`events:<key>`), written with the event and keyed
   by its id, its outbox row the delivery record (`queue_outbox.event_id`, kept after it ends); admins list the ones
   that gave up and send one again from the error log's API (`errors.read`, `errors.manage`). It gets the `full` view,
   as the system. An immediate subscriber gets the event as stored, without a database (the transaction is over), so a
   change emits from a transaction SHADE runs (`inTransaction`); an event's retention waits for its deliveries.
5. **Subscriptions.** Core features subscribe in code (`subscribe(name, key, handler, { delivery, feature, repair })`):
   search, path moves and review withdrawal durably, cache tag clearing and team presence immediately; the kernel's
   core events (`onCoreEvent`) are gone.
   Plugins subscribe in the manifest part `on`, with the capability `subscribe` (its consent lines are the events it
   hears; `events` until 16 November 2026), which takes core events too: the nine hooks become subscriptions to
   catalog events (`onEntrySave` to `entries.entry.saved` and so on); the hook names were kept as aliases until batch K2
   removed them, so a plugin hears these events in `on` only. A durable plugin subscription runs as the plugin's own principal with `causedBy` in its context; what the
   caller could do no longer travels with it, so a plugin that wrote with the caller's rights in a hook declares the
   grants it needs in `uses`. A subscriber is skipped while its plugin or feature is off; durable jobs of a switched-off
   plugin wait instead of being dropped.
6. **The other paths become adapters:**
   - **Plugin hooks and `on`**: plugin subscriptions (point 5).
   - **Untrusted plugins**: subscriptions delivered to the sandbox's hook endpoint with the `ids` view, durable, and
     for any catalog event their capabilities allow, not four.
   - **Outgoing webhooks**: an external subscriber per endpoint with the `external` view, keeping Standard Webhooks
     signing, the delivery log and resend. Core events with an `external` view (an entry published) can now be sent
     to n8n, Zapier or Make.
   - **Realtime**: a plugin may map events to realtime topics in its `realtime` part (an immediate subscription); the
     direct `sendRealtimeUpdate` and `sendRealtimeMessage` stay for what is not an event.
   - **The rebuild trigger**: a durable subscriber to the publishing events with its debounce, so a request that dies
     after publishing still rebuilds.
   - **0002's extension point D5**: `content-delivery.build.succeeded` and `media.file.deleted` are catalog events; purge subscribes to
     them, and plugins can too. `onMediaFilesDeleted` goes.
   - **Form submissions** (built 18 November 2026, batch E3a; decided with Dimitri) and **payments' status** (built with E2, 18 November 2026):
     the forms plugin emits one event, `forms.submission.received`, and a subscriber filters on `form.key` itself; an
     admin's per-form connection, resend and per-form webhook consent are not rebuilt and wait until after 0.1.0, and
     core has no form deliveries. The payments plugin emits `payments.payment.<status>` and `payments.payment.refunded` in the webhook's
     transaction, and commerce subscribes durably in `on`, keeping to its own payments by the event's `source` and
     reading the payment again. Mollie's retries feed one emit per change; `onStatus`, `handled_status` and the
     missed-status delivery on switch-on are gone.
   - **Errors**: `errors.error.reported` is an immediate event, never durable, so a failing subscriber cannot feed
     itself; the error forwarder is its one plugin subscriber.
7. **What stays outside the bus.** announce/follow is infrastructure between containers ("re-read Postgres"), not a
   domain event, and keeps its channels; maintenance changes follow it. The audit log is a record, not a bus. The
   queue and `afterCommit` are the bus's transports, not buses.
8. **Limits.** At most 64 KB of `data` per event (larger things are referenced by id); a `causedBy` chain deeper than 8
   events is refused (loops); per-plugin emit and subscription counts are capped and count toward the queued-jobs
   limit of 0004 point 15. No ordering is promised; `at` and the subject's version let a subscriber drop stale events.
9. **What new plugins build on.** A plugin declares its events with schema and views in `emits`, emits with `emit(ctx,
   …)` inside its own transactions, and hears core's and other plugins' events in `on`, choosing `durable`
   (default) or `immediate`. Payments emits status events; forms emits submissions (each subscriber filters on the form's key); editorial
   subscribes to entry events (translation state, review withdrawal) and emits its own; import emits one event per
   finished import.
10. **Form submissions for plugins are an event** (decided with Dimitri, 18 November 2026; built in batch E3a; it
    replaced the capability `forms` and `forms: { onSubmission }`). The forms plugin emits one event per submission,
    `forms.submission.received`, with `{ id, form: { id, key, version }, language, answers: [{ key, kind, role, value }],
    consent }`. A plugin hears it in its manifest's `on` (point 6) and filters on
    `form.key` itself; the delivery, its retries and its health card are the event bus's (point 12). A plugin that is
    off receives nothing. What a plugin keeps of a submission is personal data it must register. Untrusted plugins may
    not receive them.
    - **Not built now:** an admin connecting a form to a plugin, sending a failed delivery again from the inbox, and a
      webhook's consent per form. They wait until after 0.1.0; there is no `form_plugin_connections`, no
      `form_submission_deliveries` and no `forms.deliver` queue.
11. **Realtime updates** (`realtime`, `features/realtime`; built 31 October 2026 as `live`, the shop's Order status page
    first; renamed 15 November 2026, [0002](0002-what-belongs-in-core.md) point 9.1): the updates channel of the
    `realtime` capability, server-sent events that tell the pages keeping a route's answer that it changed, so they
    ask again. Its other channel is a trusted plugin's sockets (point 15).
    - A public or user `GET` route that says what it answers names its answer's topic
      (`realtime: request => 'order:<id>'`). A page that keeps the answer (a client island's repeating call with
      `repeat.realtime`) asks the route's own address for
      `text/event-stream`, and the API runs the route as for any call (its rate limit, auth and handler) before it
      opens the stream, so only whoever may read the answer listens.
    - The plugin calls `sendRealtimeUpdate(ctx, topic)` after its change committed; an update says only "ask again" (a
      `changed` event), never what changed, so the route's own check decides what the page sees. Updates go between
      containers on the messages port (`realtime:<plugin>:<topic>`,
      [0007](0007-postgres-and-redis.md)).
    - The browser reconnects by itself, and the page still asks every 30 seconds (`every`) in case it missed one; a
      stream ends after five minutes, is pinged every 25 seconds, and one address keeps at most ten open per container.
    - The `realtime` capability's update lines are the routes with `realtime`, worded apart from its sockets on the
      consent. It is for both kinds of plugin: an untrusted plugin's public `GET` route may say
      `realtime: 'order:{id}'` (never cached) and it sends updates through the bridge (`realtime.send`), rate limited
      per plugin ([0011](0011-trusted-and-untrusted-plugins.md) point 21). The feature switch is `realtime`.
    - Realtime updates on team members' screens (built 14 November 2026, the entry editor's "who else has this open"
      first): the admin's editor listens to a server-sent stream of its own at the same origin, with the session
      cookie (`/api/collections/<slug>/<id>/presence`), on a team topic between containers (`team:entries:<slug>:<id>`).
      An open, visible editor sends a heartbeat every 10 seconds; the member is kept in Redis for 20 seconds, so a
      closed tab is gone within that. A member joining or leaving, and every save of the entry, is announced; the
      stream reads again what its member may see, shows the others by name and says who saved. Only team members in
      person through the admin, never a token, a plugin or a visitor, and only on collections they may read, checked on
      every heartbeat and read, and on the stream with the session on every message and every 10 seconds. Heartbeats
      are rate limited per account; it follows this feature's switch. Locking an entry is not part of it: a save over a
      change made meanwhile is refused as before. It is a feature of its own, `features/presence`, above entries, which
      it asks whether the member may have the entry open and who saved it last (`entryLastSave`).
    - Two-way connections with visitors (WebSockets, for trusted plugins) are
      point 15, under the same capability.
12. **Events between plugins** (built 4 November 2026, trusted plugins first; `features/webhooks/server/events.ts`). A
    plugin hears another plugin's changes without either knowing the other's code: the shop's `order.*` events reach a
    loyalty or bookkeeping plugin. A listener is always optional: while the sender is off or not installed it hears
    nothing. A plugin that can't work without the sender says so with `requires`
    ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)); an event is never required on its own.
    - **12.1 A plugin's declared webhook events are its events for other plugins too.** The `webhooks` capability's
      `events` (0013 point 16) already names each event with what it means; a separate declaration would only repeat it. A
      plugin with events but no addresses on the Webhooks screen still has listeners.
    - **12.2 A plugin listens with `on`**, a manifest part: `on: { 'commerce.order.paid': (ctx, event) => … }`, each key
      a catalog event's full name ([0014](0014-one-event-bus-and-realtime.md): core's events too), never the plugin's own, each value
      `(ctx, event) => Promise<void>` or `{ handler, delivery }`. It needs the capability
      `subscribe` (`events` until 16 November 2026, [0014](0014-one-event-bus-and-realtime.md)), whose lines are the events it hears ("hears commerce.order.paid"), so the consent says what it learns of
      another plugin's changes; a new event asks again. It may be optional. Trusted plugins only.
      (to be built) Untrusted plugins listen later, with the sandbox called at `POST /__shade/events/<event>` as for
      their schedules ([0011](0011-trusted-and-untrusted-plugins.md) point 20), when an untrusted plugin needs it.
    - **12.3 Delivery goes through the event bus** (point 4): `emit` writes
      the event in the change's transaction, and each listener's delivery is a job of its queue
      (`plugin:<listener>:on:<event>`) written with it, run after the commit: a listener never sees a change that rolled
      back, never slows the change down, and is retried with backoff when it throws (five retries, from 30 seconds).
      Each runs on the worker container role, as the listener itself (`asPlugin`), and waits while it is off.
    - **12.4 What a listener gets** is the event (`ShadeEvent` in the SDK): its `data` as the sender wrote it, its
      `source` (the sender), its subject, who caused it and when. It reaches nothing of the sender's beyond that: no
      tables, no settings, no context.
    - **12.5 Failures.** A listener that lost the capability or is gone hears nothing. A delivery past its retries is
      recorded on its job, which its health card counts (0013 point 19), and is on the Errors screen's failed deliveries.
13. **Long-lived connections for processes** (built 11 November 2026, ahead of a first client; the `streams` option of
    `network` since 15 November 2026, [0002](0002-what-belongs-in-core.md) point 9.5, was the capability `connections`). A trusted plugin's process may hold WebSockets and https streams without stepping outside SHADE's
    rules for leaving the instance. Thread tasks (0013 point 21) don't fit: they run at most a minute; a process (0013 point 12)
    lasts and is restarted.
    - **13.1 A `network` option, `streams`**, for trusted plugins' processes only, required or optional with the
      capability (`kernel/plugins/capabilities/types.ts`, defined in `features/plugin-manager/server/capability-definitions.ts`,
      schema `NetworkParamsSchema`, each entry `StreamPattern`): `network: { streams: ['wss://stream.example.com',
      'https://events.example.com', 'https://*.example.org'] }`. Each entry is a protocol and a host (a wildcard for
      subdomains), on the default port, and is a `stream …` line on the consent screen and the Plugins page, worded
      apart from the hosts it calls, so a new one asks again. An untrusted plugin that declares streams is refused. A `ws://` or `http://` entry,
      an IP address and a local name are refused when the declaration is checked.
    - **13.2 One way to open them**: `ctx.connections.open(url, options)` inside a process, never in a route, a
      schedule, a thread task or the sandbox. `Connections` is a port on `ServiceContext` (`kernel/ports.ts`), set only
      on the context a process's thread makes for the plugin (`withProcessConnections`,
      `features/plugin-manager/server/connections.ts`); another plugin's hook running in the thread does not inherit
      it. `open` is async and resolves as the first attempt starts: a refusal (FORBIDDEN in `connectionRefusal`'s
      words, counted in `plugin_refusals` as `capability.network`) throws there; everything after goes to the
      handlers. Options: `headers`, `protocols`, and the handlers `open`, `message`, `closed` and `failed`. The
      connection has `send` (WebSocket only; false when not open) and `close()`.
      - The same address rules as `pluginFetch`: `kernel/connections.ts` calls `checkedAddress` and `nodeSend` of
        `kernel/outbound.ts`. The plugin manager's verdict comes first (declared host and protocol, default port),
        then every address the name resolves to must be public, and the connection goes to the address checked, TLS
        checked against the name. A WebSocket upgrade or a stream answered with a redirect is refused.
      - The WebSocket client is `ws`, imported in `apps/api` only (`apps/api/src/threads/websocket-client.ts`); the
        kernel declares the port `WebSocketConnector` and the process thread passes the API's implementation to
        `withProcessConnections`. The client hands `ws` a TLS socket to the checked address (`createConnection`: no
        lookup of its own), with `followRedirects: false`, `maxPayload` 1 MB and no compression. Node's own
        `WebSocket` connects by host name, so a second lookup would sit between the check and the connection.
      - A stream is a `GET` read as it comes (`accept-encoding: identity`, status 200). Headers the plugin gives go to
        the address's own origin only, and never `Host`, `Upgrade`, `Connection` or `Sec-WebSocket-*`. Without the
        port (the SDK's `runProcessOnce`) only streams open.
    - **13.3 Limits per connection**, set by SHADE: a message or chunk of at most 1 MB (an over-size frame is refused
      from its header, before it is read); messages handed over one at a time and in order; a megabyte behind holds the
      socket back (for a WebSocket the hold reaches the socket's `pause`), and 10 seconds behind closes it (`too-slow`)
      with a `closed` event; 2 minutes without data close it (`idle`), and SHADE pings a WebSocket every 30 seconds, so
      a quiet but healthy one stays open; at most 8 open per plugin. The count is shared by the threads of a plugin's
      processes on one worker (a `SharedArrayBuffer` with a slot per thread and the total after them, raised by compare
      and swap only while below 8; `nodeThreadFactory` frees an ended thread's slot, `freeConnectionSlot`), so it is 8
      per plugin per worker: a per-instance process on several workers holds 8 on each. Credentials go only to the
      origin they were given for. A handler that throws is logged under the plugin and the connection goes on.
    - **13.4 Reconnecting is the supervisor's.** The connection manager in the thread (`ConnectionManager`) opens a
      dropped connection again with the crashed process's backoff (1 second doubling to 5 minutes, jitter), asking the
      capability and resolving the address again at every attempt; one that held for a minute starts from the
      beginning. A refusal at an attempt (the capability or the host withdrawn, a redirect) ends it: `failed` with
      `willReconnect: false`. Failed attempts never end the retrying by their number: a feed's outage ends when the
      feed is back. The thread posts every change of state to the `ProcessSupervisor`, which writes it to
      `plugin_process_status.connections` (migration 0041: kind, scheme and host only, state, attempts, last error
      scrubbed), and the Plugins page lists each connection under its process. When the process's signal aborts, the
      thread closes every connection (a close frame, the socket destroyed a second later) and refuses new ones, also
      one whose `open` was still checking its address; a terminated thread takes its sockets with it. So a stop needs
      no more than the process's own `stopTimeoutMs` ([0004](0004-an-instance.md) point 13). The
      metrics of [0018](0018-errors-alerts-and-security-testing.md) point 11 do not count connections: a thread's
      registry is not the API's.
    - **13.5 Not for untrusted plugins**: the sandbox has no processes; an untrusted plugin keeps request-and-answer
      calls only.
    - **13.6 Raw TCP, SMTP, FTP and database protocols stay out.** A client service on shade-programs
      ([0006](0006-programs-and-shade-desk.md) point 2) doesn't get them either: its outgoing calls pass the
      host's egress, to declared public hosts on port 443 only (point 2.7 there). It can hold a long-lived connection
      over 443 in a language of its own, and a trusted plugin reaches it with `callProgram` (its `programs`
      capability). A client system that needs another protocol or a private network (an ERP over a VPN, SOAP inside
      the client's network) needs a decision of its own, on shade-programs' egress, not this capability.
14. **Form submissions reach a plugin as an event, not a capability.** (Built 18 November 2026, batch E3a; decided with
   Dimitri the same day, replacing the `forms` capability and the admin's per-form connection.) Forms left core for the
   forms plugin. It sends one event, `forms.submission.received`, with the form's `key` and version, the language, the
   answers (key, kind, purpose and value) and the consent; a plugin that wants submissions subscribes in its manifest's
   `on` and filters on `form.key` itself (point 6). There is no `forms` capability, no
   `onSubmission` and no `collections.forms.*`. The admin's per-form connect, resend and per-form webhook consent wait
   until after 0.1.0. What a plugin keeps of a submission is personal data it registers.
15. **Two-way connections with visitors: sockets.** For chat, co-editing and live collaboration, a trusted plugin may
    keep WebSocket connections with visitors, without an outside service. Node has no WebSocket server of its own, so
    `ws` (8.22.1, MIT, no dependencies) is a dependency of `apps/api`, imported in one file,
    `apps/api/src/http/sockets.ts`, in `noServer` mode with compression off (`perMessageDeflate: false`) and a 64 KB
    frame limit. Everything else is core, without a Node import (the admin's bundle reaches the kernel). The docs'
    guide is *Realtime*, section *Two-way connections: sockets*. Sockets are the second channel of the `realtime`
    capability, beside its updates ([0002](0002-what-belongs-in-core.md) point 9.1, renamed from `live` on 15 November
    2026).
    - 15.1. **A trusted plugin may declare a socket route** in its manifest part `realtime: { sockets }`, the realtime
      feature's (`shade/features/realtime/server/manifest.ts`, `sockets.ts`; was the part `sockets`): `path`, `auth`, `rateLimit`, `messages`,
      `maxMessagesPerSecond`, `maxConnectionsPerAddress`, `topics`, `message`. Its auth choices are an account route's
      (`'public'`, `'account'`, `{ account: '<ability>' }`); the ability is one of the plugin's own roles (a required
      plugin's `<plugin>:<ability>` is not offered for sockets). It is served on the public container role at
      `/api/v1/account/<plugin>/…`. The `realtime` capability covers it for a trusted plugin: its lines join the consent
      under `realtime` (`socket /rooms/:room (account: chat.talk)`) and, for account sockets, under `accounts`, and the
      consent and the Plugins page say in a sentence of its own, apart from the routes' updates, that the plugin keeps
      two-way connections with visitors. An untrusted plugin keeps the updates' "ask again" only: socket messages
      carry data, which is why realtime's updates could open to the sandbox
      ([0011](0011-trusted-and-untrusted-plugins.md) point 21.1) and this can't. A `realtime` part is refused for an
      untrusted plugin at load, and a sandbox package's strict schema has no such key.
    - 15.2. **The upgrade is checked like a call.** The server's `upgrade` event becomes a Fetch request of the API's
      own app (`attachSockets`), so it passes the app's middleware and then `socketUpgrade`
      (`apps/api/src/http/controllers/sockets.ts`), in this order: the socket, plugin, `realtime` feature and capability
      (404); the page's `Origin` against the site's origin and the other frontends' (Settings → Other frontends; 403,
      none sent is refused too); the rate limits as an account route's (429); the signed-in account (the `shade_account.*`
      cookie), their ability and the plugin's `topics` (401, 403, or the plugin's own error); this address's open
      connections (429); then the Redis subscriptions (503). The `Sec-Fetch-Site: cross-site` check of account routes
      applies too. A refusal is written on the raw socket as ordinary HTTP; only an admitted upgrade reaches `ws`.
    - 15.3. **Messages are JSON, at most 64 KB**: `{ type, data }` text only, the type one of the socket's `messages`,
      `data` parsed by that type's schema. Binary closes with 1003, JSON that is not that shape or whose data does not
      fit with 1007, an unknown type or more than 20 messages a second (or the plugin's lower number) with 1008, a
      frame over 64 KB with 1009. Messages of one connection run one after the other, at most 50 waiting. Per address:
      10 open connections per container in all, and the plugin's lower `maxConnectionsPerAddress` for its socket. A
      connection listens to at most 20 topics.
    - 15.4. **Across containers through Redis.** `sendRealtimeMessage(ctx, topic, type, data)` (the SDK's server entry,
      was `sendSocketMessage`; the `realtime` capability, the plugin's own context) sends to a topic (a room, or one account, `account:<id>`), published
      on the channel `socket:<plugin>:<topic>`; every container's connections subscribed to it send the text on. The
      messages port has an optional `data` for these channels only (up to 66,000 characters); every other message
      still says "re-read". The plugin's handler runs per message as the plugin's own actor with `message.account` and
      the roles as they are now, like an account route (`forPlugin`, `bindRequestAccount`), so permissions and the audit log
      work as for a route call. A `ShadeError` goes back as an `error` message; any other error closes with 1011 and
      goes to the error log (`scope: 'socket'`). In a transaction (`inTransaction`) `sendRealtimeMessage` publishes once
      it commits, as `sendRealtimeUpdate` does: a message carries its data, so a rollback must never reach visitors.
      Without Redis it fails with UNAVAILABLE before the change; a publish that fails after the commit goes to the
      error log and the change stays.
    - 15.5. **Ends cleanly.** A connection closes with 1001 after 30 minutes (the browser opens a new one through the
      checks again) and when its container stops (`endSockets`, with the realtime streams, within the grace of
      [0004](0004-an-instance.md) point 13). Every 15 seconds it checks that the plugin, the
      realtime feature and the `realtime` capability are on (4404) and that the account still has a session and the ability
      (4403), so a sign-out or a lost ability closes it within 15 seconds, not at once. A connection that does not
      answer a ping (every 25 seconds) is cut, and one with over 1 MB unsent is closed with 1013. Metrics
      ([0018](0018-errors-alerts-and-security-testing.md) point 11): `shade_socket_connections_open`,
      `shade_socket_closes_total{reason}`, `shade_socket_messages_total{direction}`. A renewed session cookie is not
      passed on in the upgrade's answer.
    - 15.6. **The islands' actions and state** (built, batch C13 of [0002](0002-what-belongs-in-core.md), 17 November 2026,
      experimental until a second, different plugin gives islands a socket; appointments' Free times, live is the first
      account): the website plugin's engine, not core's ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)), in
      `@shadestack/render/island` with its code in a chunk of its own (`socket.ts`), loaded only by a page whose island listens.
      - A `socket` state holds what `listenSocket` hears: `{ status, count, type }`, `status` being `connecting`, `open`, `closed` or
        `failed`, `count` the messages heard and `type` the last one's. The page is rendered with it `closed`, so without
        JavaScript the server-rendered state stays as it was; nothing listens until the browser runs the island.
      - `listenSocket` (a `load` action) names the plugin, the socket's declared path (`/rooms/:room`, its `:params` given
        by expressions) and the state; `then` (up to 4 actions, checked as on `load`, never a socket) runs after each message
        and when the connection is back after a drop. `sendSocket` sends `{ type, data }` on it; the plugin's schema decides, and
        `validateTree` checks the type against the plugin's `messages` through `visitorSockets` (`findVisitorSocket` in the SDK).
      - The connection comes back after a drop, waiting 1 s and then twice as long up to 30 s, with jitter, and gives up after 8
        tries that never opened; not after a close the plugin or SHADE meant (1000, 1003, 1007, 1008, 1009, 4403, 4404). It ends
        when the island leaves the page (`stop`).
      - A plugin's message data is not bound: core cannot type what a plugin sends, so a message means "look again" and `then`
        reads the route (the plugin's `GET`, typed by its answer). Typed message data waits for a plugin that declares it.
      - Within the islands' bundle budget (point 15.6's own limit, [0016](0016-frontends-and-the-rendering-core.md)): see the
        history lines of 17 November 2026 for the size.
    - 15.7. **Server-Sent Events stay** for one-way updates: they work through every proxy and need nothing new.

## Rejected alternatives
- **An external broker** (NATS, Kafka, RabbitMQ): a second store of record beside Postgres and Redis (0007), and a
  service every instance must run.
- **Delivering inside the transaction**: a slow or failing subscriber would block or roll back the change it hears
  about; blocking checks already have their own extension points.
- **Everything durable**: presence and realtime signals would go through Postgres for no gain, and cache clears would
  lag behind the answer that caused them.
- **Hooks keeping the caller's rights when durable**: a job running later would act on rights the caller may since
  have lost; [0010](0010-permissions.md) gives the plugin its own grants instead.
- **announce/follow on the bus**: its messages say "re-read", carry no domain data, and must work while the outbox
  cannot be written (maintenance, restore).

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An event leaks personal data to a webhook or the sandbox | Views per audience; `external` only with a declared shape and consent; `ids` for untrusted | `emit.test.ts`: "offers each audience its view: full as declared, ids without data, external in its public shape"; entries' `events.test.ts`: the external view without the fields' data (the consent per address: to be built) |
| An untrusted plugin learning what it may not read through an event | Its `on` list gets the ids view only (no data), an entry's only for a collection with a public API; never an immediate-only event; each event a consent line | `shade/test/features/plugin-manager/server/untrusted.test.ts`: "hears the events of its on list in their ids view…" |
| A build starts before the redirects of the publish it is for | The publish's rebuild is asked for after the path moves, and the trigger waits while their deliveries are under way | `rebuild-events.test.ts`: "builds a publish with addresses only once its moves' redirects are written" |
| A crash after commit loses an event | Events are written in the transaction; durable delivery from the outbox | `delivery.test.ts`: "delivers after a crash between the commit and the delivery: the job waits in the outbox, and runs once" |
| A subscriber runs twice | Every subscriber is idempotent on the event `id`; the delivery record claims it | `delivery.test.ts`: the same test, the job given again runs no second time |
| Events loop between plugins | `causedBy` depth limit of 8 | `emit.test.ts`: "refuses the ninth event of a chain, each emitted while handling the one before (a loop)" |
| A durable hook acts with rights the caller lost | Durable plugin subscriptions run as the plugin, under its grants | `plugin-subscriptions.test.ts`: "runs as the plugin whatever the caller may do"; the SDK's "runs another plugin's subscription as that plugin, with its own uses" |
| A plugin floods the queue | Emit and subscription caps, counted toward the queued-jobs limit | `emit.test.ts`: "counts its deliveries toward the instance's queued-jobs limit"; `plugin-subscriptions.test.ts`: at most 50 subscriptions a plugin |

## Consequences
- Core events and hooks survive a crash; the search index job and path moves no longer depend on the request finishing.
- One delivery record and resend for every durable subscriber, not only webhooks.
- Plugins declare events once for other plugins, the sandbox and webhooks; core can offer its own events to webhooks.
- Hooks become durable and run as the plugin: the website plugin's two hook handlers (`onAddressesMoved`,
  `onPluginSwitch`) and appointments' (`onPluginSettings`) declare the grants they use.
- The `webhooks` capability keeps sending to endpoints; its event map moves to the manifest part `emits`.
- Three names, one job each: `emits` declares a plugin's events, `on` hears them, the capability `subscribe` allows
  hearing them. The word `events` leaves the manifest.

## Revisit when
- A subscriber needs ordering per subject that `at` and versions cannot give.
- Events must cross instances (0004 point 16, several instances of one client).
- The outbox's write volume becomes a measured cost on busy instances.
