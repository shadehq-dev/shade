# Events

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

One event bus (decision 0051), built in batch P2b in four parts. Parts 1 to 3 are here: the event, the catalog,
emitting in the transaction, delivering to subscribers (durable or immediate) with the delivery records, and plugins'
subscriptions (`on`; the hooks, their aliases until batch K2, are gone). The adapters (webhooks, the sandbox, realtime, the rebuild
trigger, errors) come in part 4.

## Code

- `shade/features/events/shared/events.ts`: the event every subscriber gets, `ShadeEvent` (`{ id, name, source, subject,
  at, causedBy, requestId, data }`), `EventSubject` (`{ type, id }`), `EventPrincipal` (who caused it, decision 0050
  point 1: `member`, `token`, `plugin`, `program` or `system`, with an id) and `EventView` (`full`, `ids`, `external`).
- `shade/features/events/server/events.sql.ts`: the table `events`, one row per event: its name and source, its
  subject, when, who caused it, its parent and depth in a chain of events, its request and its data.
- `shade/features/events/server/catalog.ts`: the catalog (decision 0051 point 2). `defineEvent` declares one of a core
  feature's events at import, once (`<source>.<thing>.<verb>`, starting with its source): what it means, its data's
  schema, its `full` view (the stored data, or a builder run at delivery), its `external` view (a schema of the public
  shape, a builder, or `true`), `externalOptIn` (only to webhook addresses that ask) and `personal`. A plugin's come
  from the manifest part `emits` (`registerPluginEvent`, forgotten when the catalog loads again). `eventDeclaration`,
  `eventCatalog`, and `eventInView(ctx, event, view)`: `full` as declared, `ids` with `data: null`, `external` in its
  shape, or null when the declaration offers none.
- `shade/features/events/server/emit.ts`: `emitEvent(ctx, name, subject, data)` writes the event in the transaction
  `ctx` is on (`withDb(ctx, tx)`, or `inTransaction`'s context) and gives it back; it throws outside a transaction, for
  an undeclared event, for data that doesn't fit its schema or is over 64 KB (`EVENT_DATA_MAX_BYTES`), and past a chain
  of 8 (`EVENT_CHAIN_MAX`: each event emitted while a subscriber handles another, `runInEvent`, is its child).
  `emitEvents(ctx, [{ name, subject, data }, …])` writes several the same way, together: each is checked first (one
  refused writes none), one statement writes the events and two each durable subscriber's deliveries, however many
  (read and publish speed RP4; `emitEvent` is its one-event case). The paths follow, a plugin switch's item paths and
  the deleted media files emit theirs with it (`test/features/events/server/emit.test.ts`, "several at once").
  It writes one delivery per durable subscriber with the event and runs the immediate ones after the commit, so it
  needs a transaction SHADE runs (`inTransaction`; one opened by hand is refused). `principalOf(actor)` names who
  caused it. `emit(ctx, name, subject, data)` is the SDK's: a plugin's own declared event, by its name in `emits`
  (`order.paid` → `<plugin>.order.paid`); FORBIDDEN `events.errors.pluginsOwn` outside a plugin's context; its
  deliveries count toward the instance's queued-jobs limit (CONFLICT `limits.errors.queued-jobs`).
- `shade/features/events/server/manifest.ts`: the manifest part `emits` (`PluginEventDeclaration`: `description`, `data`,
  `external`, `personal`), trusted plugins only; its events with an external view are the lines of the
  `webhooks` capability on the consent (`capabilityLines`).
- `shade/features/events/server/subscriptions.ts`: `subscribe(name, key, handler, { delivery, feature, repair })`, at
  import, by the feature that cares; `unsubscribe` (tests); `subscribersOf`. **Durable** (the default): one queue per
  key, `events:<key>` (`DELIVERY_RETRIES` 5 after the first, `DELIVERY_BACKOFF_MS` 30 seconds, doubling), its job
  written by `emitEvent` with the event, keyed by the event's id and carrying it (`queue_outbox.event_id`), so the
  job's row is the delivery record. It reads the event (`readEvent`; purged meanwhile: nothing to do), builds the
  `full` view and runs the handler as the system, inside the event (`runInEvent`). With a `feature`, its deliveries
  wait while an admin has it off. **Immediate**: run by `emitEvent` after the commit (`afterCommit`), at most once,
  with the event as stored and no `db`; it must name its `repair`; one that fails is logged and the next still runs;
  skipped while its feature is off.
- `shade/features/events/server/plugin-subscriptions.ts`: plugins' subscriptions. The manifest part `on` (each key a
  catalog event's full name, never the plugin's own; a `PluginEventListener` or `{ handler, delivery, repair }`,
  `PluginSubscription`) with the capability `subscribe` (moved here from webhooks; its lines `hears <event>`).
  `on` is a `PluginEventHandlers`: each event's data is typed from `EventPayloads` (`shared/events.ts`), which the
  feature that declares an event fills beside its `defineEvent` (declaration merging); any other event's is `unknown`.
  Types only. A failing `subscribe` check other than its own refusal (an optional one left off) is thrown, so the
  delivery is tried again and recorded, never taken for "hears nothing".
  Each plugin's `on` becomes subscriptions under `plugin:<plugin>:on:<event>`, its queue: durable by default, run as the plugin's
  own actor (`asPlugin`), handed back to wait while it is off (`QueueHandBack`), skipped when an optional `subscribe`
  is off; immediate ones run as the plugin after the commit. At most `PLUGIN_SUBSCRIPTION_MAX` (50) a plugin.
  Untrusted plugins' `on` is subscribed the same way each time they are set (`onUntrustedPlugins`, kernel), in the ids
  view. Plugins' immediate handlers (`errors.error.reported` is heard only so) are not waited for, and a failure is
  only logged. A declaration's `notHeardBy(event)` names a plugin that never hears it (`plugins.plugin.switched`: a
  plugin's own switch-off), checked when the delivery runs (`subscriptions.ts`).
- Adapters (part 4): `subscribeAll(key, match, handle, { feature, view, wants })` hears every catalog event `match`
  takes (never an immediate-only one), on one queue `events:<key>`, in the `view` asked for; `wants(db, name)` skips
  writing a delivery nobody takes (the webhooks: no enabled address takes the event). `immediateOnly` events
  (`errors.error.reported`) refuse durable subscribers, and `outsideEvents(work)` emits outside the current chain.
  `extendExternalView(prefix, extend)` adds to the external view of the events under a prefix (paths adds an entry's
  `path`). `deliveriesUnfinished(db, names)` says whether a delivery of those events is still under way (the rebuild
  trigger waits on `paths.addresses.moved`).
- `shade/features/events/server/kept-data.ts`: privacy finds and erases the events whose data names an address
  (`events`, any event, a plugin's included).
- `shade/features/events/server/chain.ts`: the chain of events (`runInEvent`, `handledEvent`, `EVENT_CHAIN_MAX`).
- `shade/features/events/server/deliveries.ts`: `listFailedEventDeliveries(ctx, page)` (`errors.read`; 50 a page, the
  event while it is kept) and `resendFailedEventDelivery(ctx, id)` (`errors.manage`; CONFLICT `events.errors.notFailed`
  or `events.errors.eventGone`; audited `events.resend`), served at `GET /api/errors/deliveries` and
  `POST /api/errors/deliveries/:id/resend`.
- `shade/features/events/server/kept-data.ts`: retention kind `events`, 7 days by default; never an event one of
  whose deliveries still waits or runs.
- The entries' events (`entries.entry.saved`, `.published`, `.unpublished`, `.deleted`) are declared and emitted by
  entries (`shade/features/entries/server/events.ts`).

## Tests

- `shade/test/features/events/server/emit.test.ts`: written in the transaction with who caused it and its request; none
  when the change rolls back; refused outside a transaction, undeclared, with data that doesn't fit, over 64 KB; the
  ninth event of a chain refused; principals; each audience's view; a plugin's own events;
  FORBIDDEN outside a plugin, refused for another's; odd `emits` declarations; refused for an untrusted plugin.
- `shade/test/features/events/server/delivery.test.ts`: deliveries written with the event and the immediate subscriber
  after the commit; none on a rollback; delivered after a crash between commit and delivery, and once when given
  twice; waiting while a feature is off; retries, the delivery that gave up listed and resent (audited), refused for a
  purged event and for those without the rights; a subscriber's event as its parent's child; retention waiting for
  deliveries; an immediate subscription without a repair refused; core's events never held by the limit.
- `shade/test/features/events/server/plugin-subscriptions.test.ts`: core's events delivered to `on`, as the plugin,
  after the change, in their full view; as the plugin whatever the caller may do; another plugin's event from
  `emit`; waiting while the plugin is off; untrusted plugins' `on` subscribed; refused declarations (own
  events, no capability, odd entries, no repair, too many, `hooks`); delivered once; nothing heard while `subscribe`
  is refused, tried again when the check itself fails.
- `shade/plugin-sdk/test/server.events.test.ts`: the data an `on` handler gets, typed per event (types only).
- `shade/test/features/entries/server/events.test.ts`: the entries' events.
- `shade/test/features/events/server/adapters.test.ts`: realtime topics from events; `errors.error.reported` immediate
  only and outside chains; a failing forwarder never reports itself; privacy finding and erasing events.
