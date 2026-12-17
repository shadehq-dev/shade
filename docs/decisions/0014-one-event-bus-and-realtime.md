# 0014 — One event bus, and realtime

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except live updates on team members' screens (point 11), listeners in untrusted plugins (point 12) and the islands' action and state for a socket (point 15.6). The event bus (points 1 to 9) was built on 16 November 2026, its forms and payments adapters on 18 November 2026. How it is built: `shade/kernel/events/README.md`, `shade/modules/webhooks/webhooks/README.md`, `shade/modules/realtime/realtime/README.md`, `shade/modules/content/presence/README.md`, `shade/modules/delivery/content-delivery/README.md`, `shade/modules/packages/packages/README.md` and `shade/kernel/README.md` ("Long-lived connections of a process"). Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026, to be built): points 4, 5 and 7; the body changes with the batch that builds each. Changes: [history](history/0014.md).

## Context
On 15 November 2026 "something happened" travelled on nine separate fan-outs (core's entry events, plugin hooks, hooks
to untrusted plugins, plugin events, outgoing webhooks, announce/follow, realtime, and listeners for deleted media files
and maintenance changes), with single-purpose deliveries beside them. Core events and hooks were lost on a crash; the
search index job was queued after the commit, not in it; plugin events had no delivery log while webhooks and forms
did; trusted listeners got full entries and the sandbox ids, decided per path; a plugin could not offer its events to
both other plugins and a webhook without two declarations of meaning, and core could not offer its own events to
webhooks at all.

## What it decides
1. **One event shape.** An event has an id, a name, a source, a subject (`{ type, id }`), a time, who caused it (the
   principal of [0010](0010-permissions.md) point 1), its request and its data. The name is
   `<source>.<thing>.<verb>` (`entries.entry.published`, `commerce.order.paid`), the source a core feature or plugin,
   and the id is the idempotency key for every subscriber.
2. **A catalogue of events.** Every event is declared once, where its source lives (a core feature beside its code, a
   plugin in its manifest part `emits`, which replaced the `webhooks` capability's event map): its data's schema and
   the **views** it offers: `full` (core and trusted plugins), `ids` (untrusted plugins: subject and ids only) and
   `external` (webhooks: a declared public shape; personal data only when the event says so and the endpoint is shown
   it on the consent). A subscriber gets the richest view its kind allows and nothing more. A view may be built when it
   is delivered: an entry event stores the version it is about, never the entry, and its `full` view reads that
   version, so a subscriber that runs later still gets what was saved then. So a plugin declares its events once for
   other plugins, the sandbox and webhooks, and core can offer its own to webhooks.
3. **Emitting is writing, in the transaction.** An event is written in the transaction of the change it is about, so
   it exists exactly when that change committed, and survives a crash after it; emitting outside a transaction is
   refused. Several events of one change are written together, each still checked, delivered and heard on its own.
   Emitting takes the context, not the transaction alone: the event names who caused it, its request and its parent
   event, and a plugin may emit only its own events (named under the plugin).
4. **Three kinds of delivery, chosen per subscription:**
   - **durable**: from the outbox, on the queue, at least once, retried with backoff, recorded per subscriber (outcome,
     tries, last error; resend for admins), each subscriber idempotent on the event's id. For whatever must not be
     lost: the search index, path moves, review withdrawal, plugin hooks, plugin events, webhooks, purges.
   - **immediate**: in the emitting process right after commit, at most once, for cheap effects whose loss a
     reconcile repairs and that must happen before the answer: cache tag clearing (its owed epoch already repairs it),
     team presence, realtime "ask again". An immediate subscription names its repair, or it is refused.
   - **transaction** (built 3 December 2026, RS4b; [0019](0019-kernel-modules-and-flavours.md) point 9 amends this
     point): run by `emitEvent` inside the caller's transaction, before it returns, in registration order, before the
     durable deliveries are written; a failure throws and the change rolls back. Only the kernel's own list
     `IN_TRANSACTION_SUBSCRIBERS` (holding `audit`) may register one; a module or a plugin that tries is refused at
     start. It exists for the audit record, which no change may commit without.

   No other subscription runs inside the transaction; checks that must block a change stay save, publish and field
   checks. A durable delivery is written with the event and is its own delivery record, kept after it ends; admins list
   the ones that gave up and send one again from the error log. It gets the `full` view, as the system. An immediate
   subscriber gets the event as stored, without a database, so a change emits from a transaction SHADE runs; an
   event is kept until its deliveries are done. The rules as built: `shade/kernel/events/README.md` (the bus has been the kernel's since 3 December 2026, RS4a).
5. **Subscriptions.** Core features subscribe in code: search, path moves and review withdrawal durably, cache tag
   clearing and team presence immediately; the kernel's own core events are gone.
   Plugins subscribe in the manifest part `on`, with the capability `subscribe` (its consent lines are the events it
   hears), which takes core events too: the nine hooks became subscriptions to catalogue events, and a plugin hears
   them in `on` only. Three names, one job each: `emits` declares a plugin's events, `on` hears them, `subscribe`
   allows hearing them; the word `events` left the manifest. A durable plugin subscription runs as the plugin's own
   principal, with who caused it in its context; what the caller could do no longer travels with it, so a plugin that
   wrote with the caller's rights in a hook declares the grants it needs in `uses`. A subscriber is skipped while its
   plugin or feature is off; durable deliveries of a switched-off plugin wait instead of being dropped.
6. **The other paths become adapters:**
   - **Plugin hooks and `on`**: plugin subscriptions (point 5).
   - **Untrusted plugins**: subscriptions delivered to the sandbox with the `ids` view, durable, and for any catalogue
     event their capabilities allow, not four.
   - **Outgoing webhooks**: an external subscriber per endpoint with the `external` view, keeping Standard Webhooks
     signing, the delivery log and resend. Core events with an `external` view (an entry published) can now be sent
     to n8n, Zapier or Make.
   - **Realtime**: a plugin may map events to realtime topics in its `realtime` part (an immediate subscription); a
     plugin's direct realtime updates and socket messages stay for what is not an event.
   - **The rebuild trigger**: a durable subscriber to the publishing events with its debounce, so a request that dies
     after publishing still rebuilds. It follows every address before a burst builds, so a build never reads an address
     list behind its sources. With more than one worker, only the one that holds the rebuild lease claims its
     deliveries and the path moves', so a burst of changes builds once. A worker gives the lease back as it stops;
     one that stops answering loses it 30 seconds after its last renewal, and another takes it.
     - A worker asks Redis who holds the lease before each claim. Between that answer and the claim the lease may
       change hands, so around a takeover one burst can build on two workers: a double build, never a missed one.
     - A holder that crashes while a burst waits out its quiet period loses that burst: its deliveries were already
       done, so the next holder never hears them, and the site builds at the next change. A worker that crashed lost it
       before the lease too.
   - **0002's extension point D5**: a finished build and a deleted media file are catalogue events; purge subscribes to
     them, and plugins can too. The deleted-files listener went.
   - **Form submissions** (built 18 November 2026; decided with Dimitri) and **payments' status** (built
     18 November 2026): the forms plugin emits one event per submission, and a subscriber filters on the
     form's key itself; an admin's per-form connection, resend and per-form webhook consent are not rebuilt and wait
     until after 0.1.0, and core has no form deliveries. The payments plugin emits an event per status and per refund
     in the webhook's transaction, and commerce subscribes durably in `on`, keeping to its own payments by the
     event's source and reading the payment again. Mollie's retries feed one emit per change; the payment handler, its
     handled status and the missed-status delivery on switch-on are gone.
   - **Errors**: the reported error is an immediate event, never durable, so a failing subscriber cannot feed itself;
     the error forwarder is its one plugin subscriber.
7. **What stays outside the bus.** announce/follow is infrastructure between containers ("re-read Postgres"), not a
   domain event, and keeps its channels; maintenance changes follow it. The audit log hears the bus (amended 3
   December 2026, RS4b, [0019](0019-kernel-modules-and-flavours.md) point 9: the audit entry is an in-transaction
   record on the bus, written in the change's transaction before any other subscriber runs), but it is a record, not
   a bus: no event is stored for it, no webhook or plugin hears it. The queue and `afterCommit` are the bus's
   transports, not buses.
8. **Limits.** At most 64 KB of data per event (larger things are referenced by id); a chain of events deeper than 8
   is refused (loops); per-plugin emit and subscription counts are capped and count toward the queued-jobs limit of
   0004 point 15. No ordering is promised; the time and the subject's version let a subscriber drop stale events.
9. **What new plugins build on.** A plugin declares its events with schema and views in `emits`, emits them inside its
   own transactions, and hears core's and other plugins' events in `on`, choosing durable (default) or immediate.
   Payments emits status events; forms emits submissions (each subscriber filters on the form's key); editorial
   subscribes to entry events (translation state, review withdrawal) and emits its own; import emits one event per
   finished import.
10. **Form submissions for plugins are an event** (decided with Dimitri, 18 November 2026; built the same day; it
    replaced the capability `forms` and the form's submission handler). The forms plugin emits one event per
    submission, with the form (id, key, version), the language, the answers and the consent. A plugin hears it in `on`
    (point 6) and filters on the form's key itself; the delivery, its retries and its health card are the event bus's
    (point 12). A plugin that is off receives nothing. What a plugin keeps of a submission is personal data it must
    register. Untrusted plugins may not receive them.
    - **Not built now:** an admin connecting a form to a plugin, sending a failed delivery again from the inbox, and a
      webhook's consent per form. They wait until after 0.1.0; core keeps no connections, deliveries or queue for them.
11. **Realtime updates** (built 31 October 2026 as `live`, the shop's Order status page first; renamed 15 November
    2026, [0002](0002-what-belongs-in-core.md) point 9.1): the updates channel of the `realtime` capability,
    server-sent events that tell the pages keeping a route's answer that it changed, so they ask again. Its other
    channel is a trusted plugin's sockets (point 15).
    - A public or account `GET` route that says what it answers names its answer's topic. A page that keeps the answer
      asks the route's own address for an event stream, and the API runs the route as for any call (its rate limit,
      auth and handler) before it opens the stream, so only whoever may read the answer listens.
    - The plugin sends an update after its change committed; an update says only "ask again", never what changed, so
      the route's own check decides what the page sees. Updates go between containers on the messages port
      ([0007](0007-postgres-and-redis.md)).
    - The browser reconnects by itself, and the page still asks every 30 seconds in case it missed one; a stream ends
      after five minutes, is pinged every 25 seconds, and one address keeps at most ten open per container.
    - The capability's update lines are the routes with realtime, worded apart from its sockets on the consent. It is
      for both kinds of plugin: an untrusted plugin's public `GET` route may name a topic (never cached) and it sends
      updates through the bridge, rate limited per plugin ([0011](0011-trusted-and-untrusted-plugins.md) point 21).
      The feature can be switched off.
    - Realtime updates on team members' screens (built 14 November 2026, the entry editor's "who else has this open"
      first): the admin's editor listens to a stream of its own at the same origin, with the session cookie, on a team
      topic between containers. An open, visible editor sends a heartbeat every 10 seconds; the member is kept for 20
      seconds, so a closed tab is gone within that. A member joining or leaving, and every save of the entry, is
      announced; the stream reads again what its member may see, shows the others by name and says who saved. Only team members in person through the
      admin, never a token, a plugin or a visitor, and only on collections they may read, checked on every heartbeat
      and read, and on the stream with the session on every message and every 10 seconds. Heartbeats are rate limited
      per account; it follows this feature's switch. Locking an entry is not part of it: a save over a change made
      meanwhile is refused as before. It is a feature of its own above entries
      (`shade/modules/content/presence/README.md`).
    - Two-way connections with visitors (WebSockets, for trusted plugins) are point 15, under the same capability.
12. **Events between plugins** (built 4 November 2026, trusted plugins first). A plugin hears another plugin's changes
    without either knowing the other's code: the shop's order events reach a loyalty or bookkeeping plugin. A listener
    is always optional: while the sender is off or not installed it hears nothing. A plugin that can't work without the
    sender says so with `requires` ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)); an event is never
    required on its own.
    - **12.1 A plugin's declared webhook events are its events for other plugins too.** The `webhooks` capability's
      `events` (0013 point 16) already names each event with what it means; a separate declaration would only repeat
      it. A plugin with events but no addresses on the Webhooks screen still has listeners.
    - **12.2 A plugin listens with `on`**, a manifest part keyed by a catalogue event's full name (core's events too,
      point 5), never the plugin's own, each with its handler and delivery. It needs the capability `subscribe`, whose
      lines are the events it hears ("hears commerce.order.paid"), so the consent says what it learns of another
      plugin's changes; a new event asks again. It may be optional. Trusted plugins only.
      (to be built) Untrusted plugins listen later, with the sandbox called as for their schedules
      ([0011](0011-trusted-and-untrusted-plugins.md) point 20), when an untrusted plugin needs it.
    - **12.3 Delivery goes through the event bus** (point 4): the event is written in the change's transaction, and
      each listener's delivery is a job of its own queue written with it, run after the commit: a listener never sees a
      change that rolled back, never slows the change down, and is retried with backoff when it throws (five retries,
      from 30 seconds). Each runs on the worker container role, as the listener itself, and waits while it is off.
    - **12.4 What a listener gets** is the event: its data as the sender wrote it, its source (the sender), its
      subject, who caused it and when. It reaches nothing of the sender's beyond that: no tables, no settings, no
      context.
    - **12.5 Failures.** A listener that lost the capability or is gone hears nothing. A delivery past its retries is
      recorded on its job, which its health card counts (0013 point 19), and is on the Errors screen's failed
      deliveries.
13. **Long-lived connections for processes** (built 11 November 2026, ahead of a first client; the `streams` option of
    `network` since 15 November 2026, [0002](0002-what-belongs-in-core.md) point 9.5, was the capability
    `connections`). A trusted plugin's process may hold WebSockets and https streams without stepping outside SHADE's
    rules for leaving the instance. Thread tasks (0013 point 21) don't fit: they run at most a minute; a process (0013
    point 12) lasts and is restarted. How it is built: `shade/kernel/README.md`, "Long-lived connections of a process".
    - **13.1 A `network` option, `streams`**, for trusted plugins' processes only, required or optional with the
      capability: each entry a protocol (`wss` or `https`) and a host (a wildcard for subdomains), on the default port,
      a `stream …` line on the consent screen and the Plugins page, worded apart from the hosts it calls, so a new one
      asks again. An untrusted plugin that declares streams is refused; so are `ws://` and `http://` entries, IP
      addresses and local names, when the declaration is checked.
    - **13.2 One way to open them**: from inside a process only, never a route, a schedule, a thread task or the
      sandbox; another plugin's code running in the thread does not inherit it. A refusal (counted as the `network`
      capability's) throws when the first attempt starts; everything after goes to the handlers. The same address rules
      as `pluginFetch`: the declared host and protocol first, then every address the name resolves to must be public,
      and the connection goes to the address checked, TLS checked against the name (Node's own `WebSocket` would look
      the name up again). A WebSocket upgrade or a stream answered with a redirect is refused. Headers the plugin gives
      go to the address's own origin only, never the headers that set up the connection.
    - **13.3 Limits per connection**, set by SHADE: a message or chunk of at most 1 MB (an over-size frame refused from
      its header, before it is read); messages handed over one at a time and in order; a megabyte behind holds the
      socket back, and 10 seconds behind closes it; 2 minutes without data close it, and SHADE pings a WebSocket every
      30 seconds, so a quiet but healthy one stays open; at most 8 open per plugin per worker (a per-instance process on
      several workers holds 8 on each). Credentials go only to the origin they were given for. A handler that throws is
      logged under the plugin and the connection goes on.
    - **13.4 Reconnecting is the supervisor's.** A dropped connection is opened again with the crashed process's backoff
      (1 second doubling to 5 minutes, jitter), asking the capability and resolving the address again at every attempt;
      one that held for a minute starts from the beginning. A refusal at an attempt (the capability or the host
      withdrawn, a redirect) ends it. Failed attempts never end the retrying by their number: a feed's outage ends when
      the feed is back. Each connection's state (kind, scheme and host only, attempts, last error scrubbed) is on the
      Plugins page under its process. When the process stops, every connection closes and new ones are refused, so a
      stop needs no more than the process's own stop time ([0004](0004-an-instance.md) point 13). The metrics of
      [0018](0018-errors-alerts-and-security-testing.md) point 11 do not count connections.
    - **13.5 Not for untrusted plugins**: the sandbox has no processes; an untrusted plugin keeps request-and-answer
      calls only.
    - **13.6 A standard socket, `pluginSocket(ctx, url)`** (1 December 2026; experimental, like point 13 of
      [0011](0011-trusted-and-untrusted-plugins.md), until a second plugin uses sockets): a WebSocket in the standard's shape
      (`readyState`, `send`, `close(code)`, `onopen`, `onmessage`, `onerror`, `onclose`) over `ctx.connections`, for
      libraries that expect one (a gateway client). Everything in 13.1 to 13.4 holds, since it is one of those connections:
      the same `streams` declaration, address checks and pinning, 1 MB a message, and the cap of 8 per plugin. It does not
      reconnect: it ends with a close event, and a library that wants another opens another, which is checked again. A
      failed attempt is an `error` event and a close event with code 1006. **Every attempt to connect, a connection's
      first and each reconnect, counts against the plugin's 120 a minute for the host** ([0011](0011-trusted-and-untrusted-plugins.md)
      point 13), so a reconnect loop is refused at once and not queued; at the first attempt the plugin's `open` throws
      `OutboundFailure` (`throttled`), at a reconnect the attempt fails and is tried again after the backoff. A close
      frame carries the code the plugin gives (1000, or 3000 to 4999), so a gateway keeps a session it means to resume.
    - **13.6 Raw TCP, SMTP, FTP and database protocols stay out.** A client service on shade-programs
      ([0006](0006-programs-and-shade-desk.md) point 2) doesn't get them either: its outgoing calls pass the host's
      egress, to declared public hosts on port 443 only (point 2.7 there). It can hold a long-lived connection over 443
      in a language of its own, and a trusted plugin reaches it with `callProgram` (its `programs` capability). A
      client system that needs another protocol or a private network (an ERP over a VPN, SOAP inside the client's
      network) needs a decision of its own, on shade-programs' egress, not this capability.
14. **Form submissions reach a plugin as an event, not a capability.** (Built 18 November 2026; decided with
    Dimitri the same day, replacing the `forms` capability and the admin's per-form connection.) Forms left core for the
    forms plugin, which sends one event per submission (point 10); a plugin that wants submissions subscribes in `on`
    and filters on the form's key itself (point 6). There is no `forms` capability, no submission handler and no
    grant on the forms collections for a plugin. The admin's per-form connect,
    resend and per-form webhook consent wait until after 0.1.0. What a plugin keeps of a submission is personal data
    it registers.
15. **Two-way connections with visitors: sockets.** For chat, co-editing and live collaboration, a trusted plugin may
    keep WebSocket connections with visitors, without an outside service. Node has no WebSocket server of its own, so
    `ws` (MIT, no dependencies) is a dependency of the API, imported in one file, with compression off and a 64 KB
    frame limit. Everything else is core, without a Node import (the admin's bundle reaches the kernel). Sockets are the second channel of the `realtime`
    capability, beside its updates ([0002](0002-what-belongs-in-core.md) point 9.1). How it is built:
    `shade/modules/realtime/realtime/README.md`, "Sockets".
    - 15.1. **A trusted plugin may declare a socket route** in its `realtime` part, with its path, auth, rate limit,
      message types and limits. Its auth choices are an account route's (public, any account, or an ability of the
      plugin's own roles; a required plugin's abilities are not offered for sockets). It is served on the public
      container role under the account API. The consent lists each socket under `realtime` (and, for account
      sockets, under `accounts`), and says in a sentence of its own, apart from the routes' updates, that the plugin
      keeps two-way connections with visitors. An untrusted plugin keeps the updates' "ask again" only: socket
      messages carry data, which is why realtime's updates could open to the sandbox
      ([0011](0011-trusted-and-untrusted-plugins.md) point 21.1) and this can't; a `realtime` part is refused for an
      untrusted plugin at load, and a sandbox package has no such key.
    - 15.2. **The upgrade is checked like a call.** It passes the API's own middleware and then, in order: the socket,
      plugin, feature and capability; the page's origin against the site's and the other frontends' (none sent is
      refused too); the rate limits as an account route's; the signed-in account, their ability and the plugin's
      topics; this address's open connections; then the Redis subscriptions. The cross-site check of account routes
      applies too. A refusal is ordinary HTTP; only an admitted upgrade reaches `ws`.
    - 15.3. **Messages are JSON, at most 64 KB**: a type and data, text only, the type one of the socket's declared
      ones and the data checked by its schema; anything else closes the connection. At most 20 messages a second (or
      the plugin's lower number); one connection's messages run one after the other, at most 50 waiting. Per address:
      10 open connections per container in all, and the plugin's lower number for its socket. A connection listens to
      at most 20 topics.
    - 15.4. **Across containers through Redis.** A plugin sends to a topic (a room, or one account) from its own
      context with the `realtime` capability; every container's connections on that topic send it on. Only these
      messages carry data on the messages port; every other message still says "re-read". The plugin's handler runs
      per message as the plugin's own actor with the account and its roles as they are now, like an account route, so
      permissions and the audit log work as for a route call. A plugin's error goes back as an error message; any
      other error closes the connection and goes to the error log. A message sent in a transaction goes out once it
      commits: a rollback must never reach visitors. Without Redis it fails before the change; a publish that fails
      after the commit goes to the error log and the change stays.
    - 15.5. **Ends cleanly.** A connection closes after 30 minutes (the browser opens a new one through the checks
      again) and when its container stops (within the grace of [0004](0004-an-instance.md) point 13). Every 15 seconds
      it checks that the plugin, the feature and the capability are on and that the account still has a session and
      the ability, so a sign-out or a lost ability closes it within 15 seconds, not at once. A connection that does not
      answer a ping (every 25 seconds) is cut, and one with over 1 MB unsent is closed. Connections, closes and messages
      are metrics ([0018](0018-errors-alerts-and-security-testing.md) point 11). A renewed session cookie is not passed
      on in the upgrade's answer.
    - 15.6. **The islands' actions and state** (built under [0002](0002-what-belongs-in-core.md), 17 November
      2026, experimental until a second, different plugin gives islands a socket; appointments' Free times, live is the
      first account): the website plugin's engine, not core's ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)),
      its code loaded only by a page whose island listens.
      - A socket state holds what the island hears (its status, the messages heard and the last one's type). The page is
        rendered with it closed, so without JavaScript the server-rendered state stays as it was; nothing listens until
        the browser runs the island.
      - A load action listens on a plugin's declared socket path and runs up to 4 actions (checked as on load, never a
        socket) after each message and when the connection is back; a send action sends on it. The plugin's schema decides, and the tree's check holds the
        type to the plugin's declared messages.
      - The connection comes back after a drop, waiting 1 s and then twice as long up to 30 s, with jitter, and gives up
        after 8 tries that never opened; not after a close the plugin or SHADE meant. It ends when the island leaves the
        page.
      - A plugin's message data is not bound: core cannot type what a plugin sends, so a message means "look again" and
        the island reads the plugin's route, typed by its answer. Typed message data waits for a plugin that declares it.
      - Within the islands' bundle budget ([0016](0016-frontends-and-the-rendering-core.md)): see the history lines of
        17 November 2026 for the size.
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
| An untrusted plugin learning what it may not read through an event | Its `on` list gets the ids view only (no data), an entry's only for a collection with a public API; never an immediate-only event; each event a consent line | `shade/test/modules/packages/packages/server/untrusted.test.ts`: "hears the events of its on list in their ids view…" |
| A build reads an address list behind its sources | A full follow of every address before the burst builds | `rebuild-trigger.test.ts`: "follows every address before the targets build, so they read an index that says what the sources say" |
| A build starts before the redirects of the publish it is for | The publish's rebuild is asked for after the path moves, and the trigger waits while their deliveries are under way | `rebuild-events.test.ts`: "builds a publish with addresses only once its moves' redirects are written" |
| Two workers each build part of one burst of changes | The rebuild lease: only its holder's worker claims the rebuild's and the path moves' deliveries; it is given back on stopping, and another takes over when it stops answering | `rebuild-workers.test.ts`: "builds a burst shared out between the workers once", "builds on the other worker once the holder stops and gives the lease back"; `rebuild-lease.test.ts`: "goes to another worker once its holder stops renewing and the lease runs out" |
| A crash after commit loses an event | Events are written in the transaction; durable delivery from the outbox | `delivery.test.ts`: "delivers after a crash between the commit and the delivery: the job waits in the outbox, and runs once" |
| A subscriber runs twice | Every subscriber is idempotent on the event `id`; the delivery record claims it | `delivery.test.ts`: the same test, the job given again runs no second time |
| Events loop between plugins | `causedBy` depth limit of 8 | `emit.test.ts`: "refuses the ninth event of a chain, each emitted while handling the one before (a loop)" |
| A durable hook acts with rights the caller lost | Durable plugin subscriptions run as the plugin, under its grants | `plugin-subscriptions.test.ts`: "runs as the plugin whatever the caller may do"; the SDK's "runs another plugin's subscription as that plugin, with its own uses" |
| A plugin floods the queue | Emit and subscription caps, counted toward the queued-jobs limit | `emit.test.ts`: "counts its deliveries toward the instance's queued-jobs limit"; `plugin-subscriptions.test.ts`: at most 50 subscriptions a plugin |

## Revisit when
- A subscriber needs ordering per subject that `at` and versions cannot give.
- Events must cross instances (0004 point 16, several instances of one client).
- The outbox's write volume becomes a measured cost on busy instances.
