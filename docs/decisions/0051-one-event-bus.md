# 0051 — One event bus: events written in the transaction, two kinds of delivery, everything else an adapter

**Status: Accepted** (15 November 2026). Being built, batch P2b (shade-workspace: plans/core-boundary-batches-2026-11-15.md),
in four parts, all built on 16 November 2026: the event, the catalog, `emitEvent` in the transaction, the entries'
events (part 1); durable and immediate delivery, core's listeners on the bus, waiting while a plugin is off, the emit
caps (part 2); plugins' `on` and the hooks as subscriptions (part 3); the adapters, and untrusted plugins' `on` list
(part 4); the hook runner removed right after (`ctx.hooks`, `HookRunner`, `noopHooks`, `test.hooks`). Left: the
forms adapter of point 6 is built (batch E3a, 18 November 2026), and the payments one with E2 (18 November 2026). Proposed as batch P2 of the 0049 plan; built before phase E, so the payments, forms, editorial and import plugins
emit and hear events one way. It would amend [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8
(the queue as its transport), [0009](0009-the-sdk-contract-and-where-plugins-appear.md) (hooks),
[0010](0010-services-shade-gives-plugins.md) point 27 (events between plugins) and the webhooks points of 0010, and it
is how 0049's extension point D5 (events for a finished build and a deleted media file) gets built.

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
   `subject` what it is about (`{ type, id }`), `causedBy` the principal of [0050](0050-one-permission-model.md) point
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
   - **0049's extension point D5**: `content-delivery.build.succeeded` and `media.file.deleted` are catalog events; purge subscribes to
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
   limit of 0002 point 17. No ordering is promised; `at` and the subject's version let a subscriber drop stale events.
9. **What new plugins build on.** A plugin declares its events with schema and views in `emits`, emits with `emit(ctx,
   …)` inside its own transactions, and hears core's and other plugins' events in `on`, choosing `durable`
   (default) or `immediate`. Payments emits status events; forms emits submissions (each subscriber filters on the form's key); editorial
   subscribes to entry events (translation state, review withdrawal) and emits its own; import emits one event per
   finished import.

## Rejected alternatives
- **An external broker** (NATS, Kafka, RabbitMQ): a second store of record beside Postgres and Redis (0003), and a
  service every instance must run.
- **Delivering inside the transaction**: a slow or failing subscriber would block or roll back the change it hears
  about; blocking checks already have their own extension points.
- **Everything durable**: presence and realtime signals would go through Postgres for no gain, and cache clears would
  lag behind the answer that caused them.
- **Hooks keeping the caller's rights when durable**: a job running later would act on rights the caller may since
  have lost; [0050](0050-one-permission-model.md) gives the plugin its own grants instead.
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
- Events must cross instances (0002 point 18, several instances of one client).
- The outbox's write volume becomes a measured cost on busy instances.

## History
- 15 November 2026: proposed (batch P2 of the 0049 plan), from a reading of the code at workspace `e8dffef`.
- 15 November 2026: accepted by Dimitri.
- 16 November 2026: "door" renamed "extension point", as in [0049](0049-what-belongs-in-core.md) (Dimitri).
- 16 November 2026: part 1 of P2b built: the event and the table `events`, the catalog with its views, `emitEvent` in the
  transaction with its limits, and the entries' events emitted in their changes' transactions. Settled with Dimitri
  before the build: `emitEvent` takes the context (point 3); `emits` declares, `on` hears, the capability `subscribe`
  (was `events`) allows hearing (points 2, 5, 9); an entry event stores its version, not the entry, and its `full` view
  reads that version, a deletion its last (point 2, for 0049's D1); entries' `external` view is their collection, id,
  version, language, status, title and address, never their fields, with `entries.entry.saved` (drafts) only for an
  address that asks for drafts; every job of a switched-off plugin waits (point 5, part 2); untrusted plugins'
  `onPublish` and `onUnpublish` were removed with the hooks (part 4, batch K2).
- 16 November 2026: part 2 of P2b built: `subscribe` with durable delivery (a job per subscriber written with the event,
  its outbox row the delivery record, resent by admins) and immediate delivery (after the commit, naming its repair);
  search, path moves, review withdrawal, cache tag clearing and team presence moved onto the bus and the kernel's core
  events removed; every job of a switched-off plugin waits (Dimitri, 16 November 2026); a plugin's deliveries count
  toward the queued-jobs limit.
- 16 November 2026: part 3 of P2b built. `on` takes core's and other plugins' events, durable by default (the plugin's
  queue `plugin:<plugin>:on:<event>`) or immediate with a repair, as the plugin's own actor; the eight hooks are their
  events' aliases until 0.1.0 (`registerHookAlias`, payloads unchanged), untrusted plugins' entry hooks included, and
  `onErrorReported` stays a hook until part 4. New catalog events: `media.file.uploaded`, `paths.addresses.moved` (100
  moves an event), `plugins.plugin.switched` (300 item paths an event; a plugin never hears its own switch-off) and
  `plugins.plugin.settings-changed`. `sendWebhookEvent` emitted on the bus until `emit` replaced it (removed in batch K2). At most 50
  subscriptions a plugin. The website and analytics plugins list `rebuild.request` in `uses`; appointments' hook needed
  no grant. A plugin that was off hears, once on again, what it missed.
- 16 November 2026: part 4 of P2b built, the adapters. Webhooks hear every event with an external view (one delivery
  per address and event, only when an address takes it; drafts only where asked; an entry's address added by paths).
  The rebuild trigger hears the entries on the worker; a publish of a collection with addresses is rebuilt after its
  path moves, and the trigger waits for their deliveries (Dimitri's note, 16 November). D5's `publishing.build.succeeded`
  and `media.file.deleted`, with the purge subscribed; `onMediaFilesDeleted` removed. `errors.error.reported`, immediate
  only, which `onErrorReported` hears. Realtime: `realtime.events` maps events to topics. A plugin's events are found
  and erased with a person they name. Untrusted plugins hear events too (Dimitri, 16 November 2026): a sandbox package
  of format version 2 lists them in `on` (instead of `hooks`; version 1 packages are read until 0.1.0), with the
  `subscribe` capability opened to them ("hears X" lines), and gets each in its ids view at
  `POST /__shade/events/<name>` on the worker, an entry's only for a collection with a public API. `ctx.hooks`,
  `HookRunner` and `test.hooks` are unused and go in the change right after this one.
- 16 November 2026: the hook runner is removed (`ServiceContext.hooks`, `HookRunner`, `createHookRunner`, `noopHooks`,
  the testing entry's `test.hooks`): every hook is an alias of an event, heard as a subscription (Dimitri's Q2 (b)).
- 17 November 2026: `sendWebhookEvent` and the `webhooks` capability's `events` map are removed (point 2): `emits` is the one place an event is declared, and its events with an external view are the capability's consent lines; commerce declares its four order events in `emits`, batch K2 (mess review rank 2).
- 17 November 2026: the hooks, aliases of their events until 0.1.0, are removed (point 5): the manifest part `hooks`,
  `registerHookAlias` and the kernel's `HookPayloads`; plugins hear the events in `on` with the `subscribe` capability,
  the website, analytics and appointments plugins included, and a plugin still never hears its own switch-off (the
  declaration's `notHeardBy`); untrusted plugins' format version 1 with `onPublish` and `onUnpublish` goes with them,
  batch K2 (mess review rank 2).
- 17 November 2026: `emitEvents` writes the events of one change together; the paths follow, a plugin switch and the
  deleted media files use it (point 3; read and publish speed RP4). Core's own: plugins still emit one at a time.
- 17 November 2026: a new catalog event, `team.member.email-changed` (`{ from, to }`), is how a plugin's records follow a person's address (batch C8, [0010](0010-services-shade-gives-plugins.md) point 32); no external view, as it holds personal data.
- 18 November 2026: batch E3a built the forms adapter of point 6 differently from its first wording: the forms plugin emits `forms.submission.received` and subscribers filter on `form.key` themselves; the per-form delivery, connect and resend are not rebuilt (Dimitri).
- 18 November 2026: point 6's payments adapter built with batch E2: the payments plugin emits `payments.payment.<status>`, commerce hears it in `on`.
- 24 November 2026: batch S5 renamed core's `publishing` feature `content-delivery` ([0004](0004-the-code-and-the-api.md) point 18); the event is `content-delivery.build.succeeded`, the subscribers `content-delivery.purge` and `content-delivery.rebuild`.
- 24 November 2026: batch RS1 removed the last mentions of the earlier names (the hooks' aliases, the `events` capability); nothing in the code reads one.
