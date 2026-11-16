# Events

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

One event bus (decision 0051), built in batch P2b in four parts. Part 1 (this) is the event, the catalog and emitting in
the transaction. Delivery to subscribers (durable and immediate), plugin subscriptions and the adapters (webhooks, the
sandbox, realtime, the rebuild trigger) come in parts 2 to 4; until then core's listeners still hear the kernel's core
events (`kernel/events.ts`) after the commit.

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
  `principalOf(actor)` names who caused it. `emit(ctx, name, subject, data)` is the SDK's: a plugin's own declared
  event, by its name in `emits` (`order.paid` → `<plugin>.order.paid`); FORBIDDEN `events.errors.pluginsOwn` outside a
  plugin's context.
- `shade/features/events/server/manifest.ts`: the manifest part `emits` (`PluginEventDeclaration`: `description`, `data`,
  `external`, `personal`), trusted plugins only; the `webhooks` capability's `events` map is read as `emits` until
  0.1.0 (each event with its data, as is, for its external view), and one event in both is refused.
- `shade/features/events/server/kept-data.ts`: retention kind `events`, 7 days by default.
- The entries' events (`entries.entry.saved`, `.published`, `.unpublished`, `.deleted`) are declared and emitted by
  entries (`shade/features/entries/server/events.ts`).

## Tests

- `shade/test/features/events/server/emit.test.ts`: written in the transaction with who caused it and its request; none
  when the change rolls back; refused outside a transaction, undeclared, with data that doesn't fit, over 64 KB; the
  ninth event of a chain refused; principals; each audience's view; a plugin's own events and the webhooks alias;
  FORBIDDEN outside a plugin, refused for another's; odd `emits` declarations; refused for an untrusted plugin.
- `shade/test/features/entries/server/events.test.ts`: the entries' events.
- `shade/test/migrations/subscribe-migration.test.ts`: the capability `events` renamed `subscribe` (migration 0068).
