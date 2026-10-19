# Core's migrations

Applied in order by `pnpm db:migrate` (or at start with `MIGRATE_ON_START=true`), tracked in the database's
`__drizzle_migrations` table. Plugins have their own migrations in their packages, tracked in their own tables.

| Migration | What it changes | Why |
| --- | --- | --- |
| `0000_baseline` | Every table of core, from scratch | Core's history restarted twice: when commerce left core (roadmap 15.5), and after the second architecture review (October 2026), which folded 0000-0008 into one. Its timestamp is 0008's, so a database that ran 0008 takes it as applied; an older one is recreated |
| `0001_errors_error_log_and_security_alerts` | Adds `error_log`, `error_log_hours`, `permission_refusals` and `security_alerts` (with `actor_ids`, the accounts an alert is about) | The error log and security alerts in core (decision 0054, platform plan step 2) |
| `0002_audit_actor_plugin` | Adds `audit_log.actor_plugin`, the plugin that acted as itself | The audit log names a plugin's own work by the actor's role, not by a name anyone may choose (decision 0055, platform plan step 3) |
| `0003_errors_plugin_refusals` | Adds `plugin_refusals`, the permission refusals of a plugin acting as itself per plugin and hour | A plugin that keeps being refused raises an alert naming it (decision 0055, platform plan step 3) |
| `0004_forms_plugin_connections` | Adds `form_plugin_connections` (the plugins connected to a form) and `form_submission_deliveries` (what each was sent of a submission) | Plugins receive the submissions of the forms an admin connects to them (decision 0055, platform plan step 3) |
| `0005_errors_error_log_reported` | Adds `error_log.reported` (`server` or `browser`), set to `browser` for the site errors stored so far | A browser's text is never quoted in an alert or an email, and a browser's report never lands in a group SHADE's own code made: site errors and plugins' admin parts (decisions 0054, 0056, platform plan step 4) |
| `0006_pages_content_node_trees` | Converts every stored block tree (`pages.content`, `pages_versions.content`: working copies and every version reviews, releases, schedules and AI changes point at) to a node tree of component nodes, the column defaults with it; reads each one back and stops, changing nothing, when one doesn't read back as it was or is neither a block tree nor a node tree. Pages stay readable while it runs (saves of the pages it converts wait); about 30 s per 10,000 versions of a page with every standard block. Rollback script: `rollbacks/0006_pages_content_node_trees.sql` | The blocks field stores node trees (decision 0058, platform plan step 6) |

## Adding one
- Change a table (`*.sql.ts`), then `pnpm --filter @shadecms/shade db:generate --name <part>_<what_changes>`, so the
  name says which part changes and how (`settings_preview_address_replaces_own_site`). A migration that only moves
  data: `drizzle-kit generate --custom --name …`, then write its SQL.
- Start the file with a comment: what it does and why (the decision or roadmap step).
- A migration that changes stored data gets a test that runs it on rows as they were (see `roles.test.ts`,
  `links.test.ts`, `schedules.test.ts`, `settings.test.ts`).
- List it in the table above.
- One that converts stored data in place (not only adding tables and columns) gets a rollback script,
  `rollbacks/<tag>.sql`, tested with it (decision 0058, amending 0017): it turns the data back without loss, or
  stops. Keep the tables readable while it runs: change rows first, and put statements that lock a table (`ALTER
  TABLE`) last.
- Never edit or reorder one that has been released: drizzle applies files by the journal's timestamp
  (`meta/_journal.json`, `when`). Names may change (the journal's `tag`); an applied migration is not run again.

## Rolling back
A release that only adds tables and columns needs nothing: the previous image runs on the new database (decision 0017).
One whose migration converts stored data (the table above names its rollback script) is rolled back with the **new**
image, before the previous image starts:

1. Stop the new image's containers (both roles) and keep them stopped: switch off restarts and automatic deploys.
   A new-image container that runs after the rollback writes the converted form again, and one that starts with
   `MIGRATE_ON_START=true` applies the migration again at once, since the rollback removed it from drizzle's history.
2. Run its rollback in a **one-off** container of the new image with the same environment, one that doesn't serve:
   `docker run --rm --env-file <the instance's env file> <new image> node console/roll-back.mjs <tag>` (in Coolify,
   the same command as a one-off task, never the terminal of a running container; in development:
   `pnpm db:rollback <tag>`). It runs the script and removes the migration from drizzle's history in one
   transaction; it refuses a migration that isn't the last applied (roll back the later ones first) and anything it
   would lose, changing nothing.
3. Start the previous image. No new-image container may run between step 2 and this one. Its next update applies the
   migration again.

What a rollback script covers is named in the table above. 0006 converts `pages` and `pages_versions` back; a blocks
field in a plugin's own collection that the new image saved stays a node tree, so the previous image serves that
entry in the new shape. No official plugin has a blocks field; a third-party plugin with one is checked before rolling
back.

**Large instances:** migrations run before the API listens. 0006 takes about 30 seconds per 10,000 page versions;
the image's health check gives a starting container 10 minutes before failures count, so a long migration isn't
marked unhealthy halfway. One past that is stopped cleanly (its transaction rolls back) and tried again on the next
start: on an instance that large, give the health check a longer start period in Coolify for this update.
