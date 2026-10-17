# Core's migrations

Applied in order by `pnpm db:migrate` (or at start with `MIGRATE_ON_START=true`), tracked in the database's
`__drizzle_migrations` table. Plugins have their own migrations in their packages, tracked in their own tables.

| Migration | What it changes | Why |
| --- | --- | --- |
| `0000_baseline` | Every table of core, from scratch | Core's history restarted when commerce left core (roadmap 15.5) |
| `0001_pages_actions_to_collection_actions` | Custom roles: `pages.*` actions become `collections.pages.*`; `pages.read` becomes `site.read` and `collections.pages.read` | Pages are a collection like any other (architecture cleanup step 4) |
| `0002_links_add_entry_columns` | Link columns: adds `<link>_collection` and `<link>_entry_id`; allows the `entry` kind | Links point at an entry of any collection, without a foreign key to pages (step 4); part 1 of 3 |
| `0003_links_move_page_links_to_entries` | Link data: every page link becomes an entry link of `pages`, in tables and in stored JSON | Part 2 of 3 |
| `0004_links_drop_page_columns` | Link columns: drops `<link>_page_id` and its foreign keys; only `entry` and `url` remain | Part 3 of 3 |
| `0005_schedules_target_page_entries` | Schedules: a page's schedule targets it as an entry of `pages` | Pages are a collection (step 4) |
| `0006_settings_preview_address_replaces_own_site` | Site settings: the own-site switch becomes the Preview address (the Site URL where there was an own site, none where there wasn't) | Decision 0047 (step 8.2) |
| `0007_analytics_tables_move_to_plugin` | Drops core's four analytics tables and their service setting; **the counts are lost** | Analytics became a plugin, which creates its tables in its own migrations (decision 0047, step 8.4) |
| `0008_publishing_schedules_and_releases_keep_version` | Schedules and release items: a `version_id` column, the version a publish puts live (empty in existing rows: the latest then) | Decisions 0035 and 0038, amended: later edits no longer go live unreviewed (second review, step 5a) |

## Adding one
- Change a table (`*.sql.ts`), then `pnpm --filter @shadecms/shade db:generate --name <part>_<what_changes>`, so the
  name says which part changes and how (`settings_preview_address_replaces_own_site`). A migration that only moves
  data: `drizzle-kit generate --custom --name …`, then write its SQL.
- Start the file with a comment: what it does and why (the decision or roadmap step).
- A migration that changes stored data gets a test that runs it on rows as they were (see `roles.test.ts`,
  `links.test.ts`, `schedules.test.ts`, `settings.test.ts`).
- List it in the table above.
- Never edit or reorder one that has been released: drizzle applies files by the journal's timestamp
  (`meta/_journal.json`, `when`). Names may change (the journal's `tag`); an applied migration is not run again.
