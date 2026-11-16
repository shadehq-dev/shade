---
name: migration
description: Write a database migration for SHADE by hand and test it on a database holding data (databaseBefore). Use when a table, column, type, enum value or stored name is renamed, when stored data is moved or converted, or whenever db:generate would have to guess.
---

# A migration written by hand

The rules are in `shade/kernel/db/migrations/README.md`, "Adding one". The routine:

1. **Generate the file.**
   - A schema change with nothing renamed: edit the `*.sql.ts`, then
     `pnpm --filter @shadestack/core db:generate --name <part>_<what_changes>`.
   - A rename, or a change of stored data: `drizzle-kit generate --custom --name <part>_<what_changes>` and write the
     SQL yourself (`ALTER TABLE … RENAME`, `ALTER TYPE … RENAME VALUE`, `UPDATE … SET action = 'new' WHERE action =
     'old'`). Never answer `db:generate`'s "renamed or dropped?" prompt: a wrong answer drops the data.
2. **Header comment**: what it does and why (the decision or roadmap step).
3. **Order**: change rows first, statements that lock a table (`ALTER TABLE`) last.
4. **Test it on rows as they were**, in `shade/test/migrations/<what>-migration.test.ts`:
   1. `databaseBefore('<tag>')` (`shade/test/testing/migrations.ts`) gives a database with every migration before it;
   2. insert rows under the **old** names with plain SQL (the code's tables already have the new names), plus rows the
      migration must leave alone (another kind of row, a name that only starts the same);
   3. run `migrate()`; check every row survived with its values under the new names, the old names are gone
      (`pg_type`, `information_schema`), and the other rows are unchanged.

   Examples: `rename-migration.test.ts`, `token-kind-migration.test.ts`, `providers-migration.test.ts`,
   `rebuild-migration.test.ts` in `shade/test/migrations/`.
5. **List it** in the README's table, naming the test, then `pnpm migrations:notes`.
6. **Run** the test (`npx vitest run shade/test/migrations/<file>`), then `pnpm test:affected`; migrations make
   `pnpm test:e2e:affected` pick the full browser suite.

Never edit or reorder a released migration.
