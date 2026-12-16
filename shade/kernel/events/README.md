# The event bus (the kernel's)

Where the event bus lives in the code and which tests cover it. Keep it true in the same pull request as the code it
describes. The bus is the kernel's since 3 December 2026 (RS4a, decision 0019 point 1.1): it was the `events` module
before, bound for the kernel.

One event bus (decision 0014), built in batch P2b in four parts. Parts 1 to 3 are here: the event, the catalog,
emitting in the transaction, delivering to subscribers (durable or immediate) with the delivery records, and modules'
subscriptions (`on`). The adapters (webhooks, the sandbox, realtime, the rebuild
trigger, errors) come in part 4.

## Code

- `shade/kernel/events/shared/events.ts`: the event every subscriber gets, `ShadeEvent` (`{ id, name, source, subject,
  at, causedBy, requestId, data }`), `EventSubject` (`{ type, id }`), `EventPrincipal` (who caused it, decision 0010
  point 1: `member`, `token`, `plugin`, `program` or `system`, with an id) and `EventView` (`full`, `ids`, `external`).
- `shade/kernel/events/events.sql.ts`: the table `events`, one row per event: its name and source, its subject, when, who caused it, its parent and depth in a chain of events, its request and its data. The kernel owns the table (row-level security, `KERNEL_TABLES`).
- `shade/kernel/events/catalog.ts`: the catalog (decision 0014 point 2). `defineEvent` declares one of a core
  feature's events at import, once (`<source>.<thing>.<verb>`, starting with its source): what it means, its data's
  schema, its `full` view (the stored data, or a builder run at delivery), its `external` view (a schema of the public
  shape, a builder, or `true`), `externalOptIn` (only to webhook addresses that ask) and `personal`. A module's come
  from the manifest part `emits` (`registerModuleEvent`, forgotten when the catalog loads again). `eventDeclaration`,
  `eventCatalog`, and `eventInView(ctx, event, view)`: `full` as declared, `ids` with `data: null`, `external` in its
  shape, or null when the declaration offers none.
- `shade/kernel/events/emit.ts`: `emitEvent(ctx, name, subject, data)` writes the event in the transaction
  `ctx` is on (`withDb(ctx, tx)`, or `inTransaction`'s context) and gives it back; it throws outside a transaction, for
  an undeclared event, for data that doesn't fit its schema or is over 64 KB (`EVENT_DATA_MAX_BYTES`), and past a chain
  of 8 (`EVENT_CHAIN_MAX`: each event emitted while a subscriber handles another, `runInEvent`, is its child).
  `emitEvents(ctx, [{ name, subject, data }, …])` writes several the same way, together: each is checked first (one
  refused writes none), one statement writes the events and two each durable subscriber's deliveries, however many
  (read and publish speed RP4; `emitEvent` is its one-event case). The paths follow, a module switch's item paths and
  the deleted media files emit theirs with it (`test/kernel/events/emit.test.ts`, "several at once").
  It writes one delivery per durable subscriber with the event and runs the immediate ones after the commit, so it
  needs a transaction SHADE runs (`inTransaction`; one opened by hand is refused). `principalOf(actor)` names who
  caused it. `emitImmediate(ctx, name, subject, data)` (RS4d) emits an immediate-only event outside any
  transaction, in the emitting process, for what has no change to commit with: never stored, never durable, never
  chained, and when the declaration is `coreOnly` never heard by a plugin either; its immediate subscribers run
  before it returns and one that fails is logged, never thrown. `emit(ctx, name, subject, data)` is the SDK's: a
  module's own declared event, by its name in `emits` (`order.paid` → `<plugin>.order.paid`); FORBIDDEN
  `events.errors.modulesOwn` outside a module's context; its deliveries count toward the instance's queued-jobs
  limit through the room-check port (`kernel/queue/module-jobs.ts`, set by the limits part, so the kernel names no
  module).
- `shade/kernel/events/manifest.ts`: the manifest part `emits` (`ModuleEventDeclaration`: `description`, `data`,
  `external`, `personal`), trusted modules only; its events with an external view are the lines of the
  `webhooks` capability on the consent (`capabilityLines`).
- `shade/kernel/events/subscriptions.ts`: `subscribe(name, key, handler, { delivery, feature, repair })`, at
  import, by the feature that cares; `unsubscribe` (tests); `subscribersOf`. **Durable** (the default): one queue per
  key, `events:<key>` (`DELIVERY_RETRIES` 5 after the first, `DELIVERY_BACKOFF_MS` 30 seconds, doubling), its job
  written by `emitEvent` with the event, keyed by the event's id and carrying it (`queue_outbox.event_id`), so the
  job's row is the delivery record. It reads the event (`readEvent`; purged meanwhile: nothing to do), builds the
  `full` view and runs the handler as the system, inside the event (`runInEvent`). With a `feature`, its deliveries
  wait while an admin has it off. **Immediate**: run by `emitEvent` after the commit (`afterCommit`), at most once,
  with the event as stored and no `db`; it must name its `repair`; one that fails is logged and the next still runs;
  skipped while its feature is off. **Transaction** (RS4b, decision 0019 point 9): run by `emitEvent` inside the
  caller's transaction, before it returns, in registration order, before the durable deliveries are written; a failure
  throws and the change rolls back. Only the kernel's list `IN_TRANSACTION_SUBSCRIBERS` (holding `audit`) may
  register one — a module or a plugin that tries is refused at start — and only for a transaction-only record.
- `shade/kernel/events/audit.ts` (with the record's declaration in `audit-record.ts`, a leaf so `emit.ts` can use it
  without a cycle): the audit record (RS4b, decision 0019 point 9, amending decision 0014 points 4 and 7).
  `recordAudit(ctx, by, entry)` and `recordAuditAlone(ctx, by, entry)` keep their names and signatures and emit
  `kernel.audit.recorded`, a transaction-only message on the bus: not written to `events`, no durable or
  immediate subscriber, no external view, no webhook. The audit module's in-transaction subscriber
  (`modules/audit/audit/server/audit.ts`) writes `audit_log` in the same transaction; with no subscriber the kernel
  refuses the record (it throws), never drops it. `AuditAction` and `AuditInput` live here too.
- `shade/kernel/events/refusals.ts` (RS4d, decision 0018 point 6, [0019](../../../docs/decisions/0019-kernel-modules-and-flavours.md)
  point 9.1): the refusal on the bus. `kernel.refusal.recorded` is declared `immediateOnly` and `coreOnly` (only
  core's subscribers hear it; a plugin's `on` for it is refused). `recordRefusal(ctx, refusal)` emits it through
  `emitImmediate` and never throws or changes the answer; `recordModuleRefusal(ctx, refusal, now)` keeps the SDK's
  name and signature and emits the same event. Core's immediate subscribers record it: the audit module's
  (`modules/audit/audit/server/refusals.ts`, the window rule on the counters port) and the errors module's
  (`modules/errors/errors/server/refusals.ts`, the hour's counts).
- An event's **audit line** (RS4c, same decision): `defineEvent` (and a module's `emits`) may declare
  `audit: { action, summary(data) }`, or `false` with the reason beside it. Emitted, the bus records one audit
  entry for the event in the change's transaction — once per emission of its subject, so an event written in parts
  (`packages.module.switched`) is audited once — through the same audit record, so a change that emits needs no
  `recordAudit` call beside it. The entry's target is the event's subject.
- `shade/kernel/events/module-subscriptions.ts`: modules' subscriptions. The manifest part `on` (each key a
  catalog event's full name, never the module's own; a `ModuleEventListener` or `{ handler, delivery, repair }`,
  `ModuleSubscription`) with the capability `subscribe` (moved here from webhooks; its lines `hears <event>`).
  `on` is a `ModuleEventHandlers`: each event's data is typed from `EventPayloads` (`shared/events.ts`), which the
  feature that declares an event fills beside its `defineEvent` (declaration merging); any other event's is `unknown`.
  Types only. A failing `subscribe` check other than its own refusal (an optional one left off) is thrown, so the
  delivery is tried again and recorded, never taken for "hears nothing".
  Each module's `on` becomes subscriptions under `package:<plugin>:on:<event>`, its queue: durable by default, run as the module's
  own actor (`asModule`), handed back to wait while it is off (`QueueHandBack`), skipped when an optional `subscribe`
  is off; immediate ones run as the module after the commit. At most `PLUGIN_SUBSCRIPTION_MAX` (50) a module.
  Untrusted modules' `on` is subscribed the same way each time they are set (`onUntrustedModules`, kernel), in the ids
  view. Modules' immediate handlers (`errors.error.reported` is heard only so) are not waited for, and a failure is
  only logged. A declaration's `notHeardBy(event)` names a module that never hears it (`packages.module.switched`: a
  module's own switch-off), checked when the delivery runs (`subscriptions.ts`).
- Adapters (part 4): `subscribeAll(key, match, handle, { feature, view, wants })` hears every catalog event `match`
  takes (never an immediate-only one), on one queue `events:<key>`, in the `view` asked for; `wants(db, name)` skips
  writing a delivery nobody takes (the webhooks: no enabled address takes the event). `immediateOnly` events
  (`errors.error.reported`) refuse durable subscribers, and `outsideEvents(work)` emits outside the current chain.
  `extendExternalView(prefix, extend)` adds to the external view of the events under a prefix (paths adds an entry's
  `path`). `deliveriesUnfinished(db, names)` (`deliveries.ts`) says whether a delivery of those events is still under
  way (the rebuild trigger waits on `paths.addresses.moved`).
- `shade/kernel/events/kept-data.ts`: what the bus keeps of an event and for how long, as functions over its table:
  the retention and privacy parts register the kinds about the kernel's table and call these, so the kernel names no
  module. Privacy finds and erases the events whose data names an address (`findEventsNaming`, `eraseEventsNaming`,
  any event, a module's included); retention purges the events past their period except those a delivery still waits
  or runs for (`purgeEvents`).
- `shade/kernel/events/chain.ts`: the chain of events (`runInEvent`, `handledEvent`, `EVENT_CHAIN_MAX`).
- `shade/kernel/events/deliveries.ts`: `readEventSummaries(db, ids)`, the events by their ids for the failed-deliveries
  screen, and `deliveriesUnfinished`. The screen itself — `listFailedEventDeliveries(ctx, page)` (`errors.read`; 50 a
  page, the event while it is kept) and `resendFailedEventDelivery(ctx, id)` (`errors.manage`; CONFLICT
  `events.errors.notFailed` or `events.errors.eventGone`; audited `events.resend`), served at
  `GET /api/errors/deliveries` and `POST /api/errors/deliveries/:id/resend` — is the errors module's
  (`shade/modules/errors/errors/server/deliveries.ts`), reading the kernel's records through its front door, as the queue's
  report is.
- The entries' events (`entries.entry.saved`, `.published`, `.unpublished`, `.deleted`) are declared and emitted by
  entries (`shade/modules/content/entries/server/events.ts`).

## Tests

- `shade/test/kernel/events/emit.test.ts`: written in the transaction with who caused it and its request; none
  when the change rolls back; refused outside a transaction, undeclared, with data that doesn't fit, over 64 KB; the
  ninth event of a chain refused; principals; each audience's view; a module's own events;
  FORBIDDEN outside a module, refused for another's; odd `emits` declarations; refused for an untrusted module.
- `shade/test/kernel/events/delivery.test.ts`: deliveries written with the event and the immediate subscriber
  after the commit; none on a rollback; delivered after a crash between commit and delivery, and once when given
  twice; waiting while a feature is off; retries, the delivery that gave up listed and resent (audited), refused for
  a purged event and for those without the rights; a subscriber's event as its parent's child; retention waiting for
  deliveries; an immediate subscription without a repair refused; core's events never held by the limit.
- `shade/test/kernel/events/module-subscriptions.test.ts`: core's events delivered to `on`, as the module,
  after the change, in their full view; as the module whatever the caller may do; another module's event from
  `emit`; waiting while the module is off; untrusted modules' `on` subscribed; refused declarations (own
  events, no capability, odd entries, no repair, too many, `hooks`); delivered once; nothing heard while `subscribe`
  is refused, tried again when the check itself fails.
- `shade/test/kernel/events/sdk-types.test.ts`: the data an `on` handler gets, typed per event (types only).
- `shade/test/modules/content/entries/server/events.test.ts`: the entries' events.
- `shade/test/kernel/events/adapters.test.ts`: realtime topics from events; `errors.error.reported` immediate
  only and outside chains; a failing forwarder never reports itself; privacy finding and erasing events.
- `shade/test/kernel/events/in-transaction.test.ts` (RS4b, decision 0019 point 9): an audited change and its entry
  commit together, the record not stored as an event; the audit insert failing rolls the change back; a rolled-back
  change leaves no entry; the entry written before any durable delivery row; a module or plugin registering an
  in-transaction subscriber refused at start; an audit record with no subscriber refused, never dropped.
- `shade/test/kernel/events/refusals.test.ts` (RS4d, decision 0018 point 6): 1,000 refusals of one subject in a
  window make one entry with the hour's exact count kept; every sign-in failure recorded; a refusal while Postgres
  is down never throws; never stored in `events` or part of a chain; a plugin's `on` for the refusal refused; a
  plugin's own refusal recorded once per window.
