# Core's migrations

Applied in order by `pnpm db:migrate` (or at start with `MIGRATE_ON_START=true`), tracked in the database's
`__drizzle_migrations` table. Plugins have their own migrations in their packages, tracked in their own tables.

| Migration | What it changes | Why |
| --- | --- | --- |
| `0000_baseline` | Every table of core, from scratch | Core's history restarted twice: when commerce left core (roadmap 15.5), and after the second architecture review (October 2026), which folded 0000-0008 into one. Its timestamp is 0008's, so a database that ran 0008 takes it as applied; an older one is recreated |
| `0001_errors_error_log_and_security_alerts` | Adds `error_log`, `error_log_hours`, `permission_refusals` and `security_alerts` (with `actor_ids`, the accounts an alert is about) | The error log and security alerts in core (decision 0019, platform plan step 2) |
| `0002_audit_actor_plugin` | Adds `audit_log.actor_plugin`, the plugin that acted as itself | The audit log names a plugin's own work by the actor's role, not by a name anyone may choose (decision 0008, platform plan step 3) |
| `0003_errors_plugin_refusals` | Adds `plugin_refusals`, the permission refusals of a plugin acting as itself per plugin and hour | A plugin that keeps being refused raises an alert naming it (decision 0008, platform plan step 3) |
| `0004_forms_plugin_connections` | Adds `form_plugin_connections` (the plugins connected to a form) and `form_submission_deliveries` (what each was sent of a submission) | Plugins receive the submissions of the forms an admin connects to them (decision 0010, platform plan step 3) |
| `0005_errors_error_log_reported` | Adds `error_log.reported` (`server` or `browser`), set to `browser` for the site errors stored so far | A browser's text is never quoted in an alert or an email, and a browser's report never lands in a group SHADE's own code made: site errors and plugins' admin parts (decisions 0009, 0019, platform plan step 4) |
| `0006_pages_content_node_trees` | Converts every stored block tree (`pages.content`, `pages_versions.content`: working copies and every version reviews, releases, schedules and AI changes point at) to a node tree of component nodes, the column defaults with it; reads each one back and stops, changing nothing, when one doesn't read back as it was or is neither a block tree nor a node tree. Pages stay readable while it runs (saves of the pages it converts wait); about 30 s per 10,000 versions of a page with every standard block. | The blocks field stores node trees (decision 0014, platform plan step 6) |
| `0007_visitors_memberships` | Adds `visitor_memberships`: a visitor's groups of a plugin (`<plugin>:<group>`), each with an optional scope (a row's id and its table's name, both or neither) and who gave it (an admin or a visitor), on delete cascade with the account | Visitor groups, declared by plugins and enforced by core (decision 0011, platform plan step 9) |
| `0008_site_tables_to_a_plugin` | Drops `pages`, `navigation`, `footer` and `posts` (with their versions and translations), `theme`, `redirects`, `deploys` and the `deploy_status` type. Copies nothing: no instance stores content yet | Website editing is an official plugin, which creates its own tables (decision 0013, platform plan step 7) |
| `0009_plugin_manager_plugin_platform_tables` | Adds `plugin_capabilities`, `plugin_process_status`, `plugin_health_checks`, `plugin_approvals`, `plugin_package_pending` and `plugin_kv`, empty | The plugin platform's scaffold: capability states, processes' status, health checks, the approval flow and kv, each filled once it is built (decisions 0003, 0007, 0008, 0010) |
| `0010_kv_uploaded_plugin_data_into_plugin_kv` | Copies every row of `uploaded_plugin_data` into `plugin_kv` (same plugin and key, its value and when it was written; no user, no counter, no expiry), then drops `uploaded_plugin_data`. One migration without a release keeping both: nothing is live yet (decision 0002 point 6) | kv for both kinds of plugin: untrusted plugins' kv is every plugin's kv, one service and one table (decision 0010 point 18, plugin platform design §7.1 item 8) |
| `0011_users_team_and_users_renamed` | Renames the team's table `users` to `team_members`, then users' tables `visitors`, `visitor_sessions`, `visitor_accounts`, `visitor_verifications` and `visitor_memberships` to `users`, `user_sessions`, `user_accounts`, `user_verifications` and `user_memberships` (columns `visitor_id` → `user_id`, `group_name` → `role`, `given_by_user` → `given_by_team_member`, `given_by_visitor` → `given_by_user`), with their keys and indexes. Rewrites what is stored under the old names, each once: the actions in custom roles, the audit log and the permission refusals (`users.*` → `team.*`, then `visitors.groups` → `users.roles` and `visitors.*` → `users.*`), the audit log's target types and the meta of roles given, the user accounts' settings (`user-accounts`), the alert rule `user-roles` and the retention key `expired-user-sessions`. One migration, without a release keeping both: nothing is live yet (decision 0002 point 6). Tested in `kernel/db/rename-migration.test.ts` | The team and users rename (naming pull requests 6 and 7, decisions 0004 point 18, 0006, 0011) |
| `0012_plugin_manager_process_status_note_and_restart` | Adds `plugin_process_status.note` (beside the state: "standby on <holder>", at most 200 characters) and `restart_requested_at` (when an admin last asked for a Restart) | Processes on the worker: a singleton's standby shows, and an admin's Restart is asked for in Postgres, which the workers follow at the `plugins` message (decision 0010 point 16, plugin platform design §7.1 item 10) |

## Adding one
- Change a table (`*.sql.ts`), then `pnpm --filter @shadestack/core db:generate --name <part>_<what_changes>`, so the
  name says which part changes and how (`settings_preview_address_replaces_own_site`). A migration that only moves
  data: `drizzle-kit generate --custom --name …`, then write its SQL.
- Start the file with a comment: what it does and why (the decision or roadmap step).
- A migration that changes stored data gets a test that runs it on rows as they were (see `roles.test.ts`,
  `links.test.ts`, `schedules.test.ts`, `settings.test.ts`).
- List it in the table above.
- One that converts stored data keeps the tables readable while it runs: change rows first, and put statements that
  lock a table (`ALTER TABLE`) last.
- Never edit or reorder one that has been released: drizzle applies files by the journal's timestamp
  (`meta/_journal.json`, `when`). Names may change (the journal's `tag`); an applied migration is not run again.

