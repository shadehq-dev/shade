# Core's migrations

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Applied in order by `pnpm db:migrate` (or at start with `MIGRATE_ON_START=true`), tracked in the database's
`__drizzle_migrations` table. Plugins have their own migrations in their packages, tracked in their own tables.
`runMigrations` (`kernel/db/migrate.ts`) refuses a database whose history holds migrations but not this folder's
first one: it was migrated by a history squashed since, and is reset, never converted
(`shade/test/kernel/db/migrate.test.ts`).

| Migration | What it changes | Why |
| --- | --- | --- |
| `0000_baseline` | Every table of core, from scratch, generated from the tables in code; written by hand at its end, `search_normalize(text)` (accents removed with the `unaccent` extension where the database allows it) | Core's 54 migrations (0000–0053) squashed into one (the second migration squash, 17 December 2026): until 0.1.0 there are no live instances (decision 0002 point 6). The earlier history is in git |
| `0001_packages_module_package_files` | Adds `module_package_files` (hash PK, content BYTEA, size, created_at): the bytes of every server package file, keyed by SHA-256 | Format 3 content-addressable package storage: the manifest in `module_packages` names file hashes, this table holds the bytes. Identical files across packages and versions share one row; an update writes only what changed |
| `0002_identity_via_admin_to_dash` | Renames the `via` enum's value `admin` to `dash` (`ALTER TYPE … RENAME VALUE`, written by hand over the generated drop and recreate) | The dash app took the name in #653; the Via value follows it, in place (decision 0004 point 6): no alias, no kept stored name, no conversion of rows. The team role `admin` (TeamRole) keeps its name |

## Adding one
Until 0.1.0 (decision 0002 point 6): no instance is live, so there is no data to protect.
- Change a table (`*.sql.ts`), then `pnpm --filter @shadestack/core db:generate --name <part>_<what_changes>`, so the
  name says which part changes and how (`settings_preview_address_replaces_own_site`).
- A rename is done in the schema, in place: rename the table, column, type, enum value or stored name in code
  (actions, audit actions, settings keys) and let `db:generate` write the migration (it asks whether a column was
  renamed or dropped and added: either answer is fine while there is no data). No alias, no kept stored name, no
  conversion of rows and no test on a database holding data.
- Start the file with a comment: what it does and why (the decision or roadmap step). `pnpm migrations:notes` checks
  every migration has one and a row in the table above.
- What `db:generate` can't express (an extension, a function, a trigger, seed rows) is written by hand at the end of
  the generated file, as the baseline's `search_normalize` is.
- Just before 0.1.0 the history was squashed again into one baseline (`0000_baseline`, 17 December 2026); the earlier
  history is in git, and a database migrated by it is refused with a message to reset it.
- From the first migration after the 0.1.0 tag, `pnpm migrations:add-only` (`scripts/migration-add-only.mjs`, run in
  CI on pull requests and by `pnpm test`) fails a migration added since the last `vX.Y.Z` tag that drops or renames a
  table, column or type, changes a column's type, adds `NOT NULL` without a default (a `serial` has one), drops a
  default, or adds a constraint or unique index that old writes could break. The previous release's containers still
  serve while the new admin migrates (decision 0004 point 6 and 13.5). What a new table holds is free, and so is a
  foreign key, check or unique constraint that names only columns the same migration adds (not when they get a default).
  `DROP CONSTRAINT` is flagged, since the SQL does not say whether it was unique or a primary key, which old `ON CONFLICT`
  writes rely on (not a foreign key or check named `_fk`, `_fkey` or `_check`, which only restrict writes); so is `DROP INDEX` of an index whose name has `uniq` or ends `_key`. A DO block is read
  for what its body drops, renames or changes. A released migration that is edited, deleted or renamed after its tag is
  a problem too: write a new one. With no release tag it passes and says so (a shallow clone with no tag warns that the
  tags may be missing). It reads core's migrations here and each plugin's only where the workspace holds them next to
  this checkout; a plugin's own repository does not run it yet. A contract step that is meant, the release after the
  code stopped using the thing, says `-- contract: <that release>` in a comment and is let through; a release that
  cannot wait is marked "needs maintenance" in its release file (`deploy/README.md`).

## Checked against a full instance
Every migration runs against a full instance in shade-workspace's `pnpm migrations:check` (`scripts/migration-check/`,
in the workspace's CI; decision 0004 point 6): from an empty database, core's migrations, then each official plugin
installed as a signed package and switched on, the API started (it applies the plugins' migrations), the site tests'
content in (`e2e/site-content.ts` and each plugin's `e2e/site-seed.ts`), every migration found in its history table,
and a few reads. Core's own run from an empty database before every database test too (the template database in
`kernel/db/testing.ts`). Only the `admin` container role (or `all`) migrates on start, with `MIGRATE_ON_START`.
