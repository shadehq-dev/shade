# Lifecycle guard

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The business layer's lifecycle guard (decision 0002 point 21.10, batch EB6): an SDK helper, not a workflow engine. What
the module SDK's `defineLifecycle` in the docs'
[background and services](https://docs.shadehq.dev/developers/plugins/background-and-services) page is made of.

## Code

- `server/lifecycle.ts`: `defineLifecycle(table, transitions)` for a module table with a `status` column: `canMove`,
  `sourcesOf`, `assertMove` (CONFLICT, key `lifecycle.errors.cannotMove`) and `move(ctx, where, to, { set?, audit?,
  event? })`. `move` needs a transaction: one `update … where status in (sources of to)`, with `set`; when a row moved,
  the audit entry (`recordAudit`) and the event (`emit`, the module's own) in the same transaction; null when the row
  was not in a source status (gone, or moved on by another change: the loser writes nothing). The shape the deliveries
  keep (`kernel/deliveries.ts`). No tables.
- SDK (`shade/module-sdk/server.ts`, experimental): `defineLifecycle`, `Lifecycle`, `LifecycleMove`, `LifecycleTable`.
- First user: commerce's orders (`server/order-transitions.ts`, `ORDER_LIFECYCLE`).

## Tests

- `shade/test/business/lifecycle/server/lifecycle.test.ts` (Postgres): the table's moves and a refused jump; a move
  only from a source status, with its columns and audit entry; two moves at once, one wins; a rollback writes nothing;
  no move outside a transaction.
- Commerce's `test/server/order-transitions.test.ts` and `test/server/service.test.ts`: its orders on it.
