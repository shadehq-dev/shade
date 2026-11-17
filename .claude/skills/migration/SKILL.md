---
name: migration
description: Write a database migration for SHADE. Until 0.1.0, a plain generated migration (renames in place, no conversion, no test on data); from 0.1.0, a hand-written one tested on a database holding data. Use when a table, column, type, enum value or stored name changes or is renamed, or when stored data moves.
---

# A migration

The rules are in `shade/kernel/db/migrations/README.md`, "Adding one" (decision 0002 point 6).

## Until 0.1.0: no live data
No instance is live, so there is no data to protect.

1. **Change the schema**: edit the `*.sql.ts`. A rename is done here, in place: the table, column, type, enum value, or
   a name stored in rows (actions, audit actions, audit target types, settings keys, queue names, feature rows). No
   alias, no kept stored name, no `UPDATE` of old rows.
2. **Generate**: `pnpm --filter @shadestack/core db:generate --name <part>_<what_changes>` (a plugin: `pnpm db:generate`
   in its folder). When drizzle-kit asks whether a column was renamed or dropped and added, either answer is fine.
3. **Header comment**: what it does and why (the decision or roadmap step); a row in the README's table; then
   `pnpm migrations:notes`.
4. Anything `db:generate` can't express (an extension, a function, a trigger, seed rows) is written by hand at the end
   of the generated file.
5. **No test on data.** Test the behaviour the schema gives (a check, an index) on a fresh test database
   (`createTestDatabase`), as any service test.
6. **Run** `pnpm test:affected`; migrations make `pnpm test:e2e:affected` pick the full browser suite. Developers reset
   their dev database after a squash (the runner refuses an earlier history and says so).

Just before 0.1.0 the history is squashed again into one baseline per package, and `RENAMES_NEED_TESTS` in
`scripts/migration-notes.mjs` is switched on.

## From 0.1.0 on: the full rules
A rename or a change of stored data is written by hand (`drizzle-kit generate --custom`): rows first, statements that
lock a table last; tested on a database holding rows under the old names (migrated up to just before it), with rows it
must leave alone; its README row names the test. Never edit or reorder a released migration.
