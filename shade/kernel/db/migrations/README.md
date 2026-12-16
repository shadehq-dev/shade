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
| `0000_baseline` | Every table of core, from scratch, generated from the tables in code; written by hand at its end, `search_normalize(text)` (accents removed with the `unaccent` extension where the database allows it) | Core's 72 migrations squashed into one (batch K0, 17 November 2026): until 0.1.0 there are no live instances (decision 0002 point 6). The earlier history is in git |
| `0001_errors_site_release` | `error_log.release`: the site build a site error's latest sample came from | A site's error report names its build (`SiteErrorInput.release`), sent on as the error's release (error-forwarding ER1, 17 November 2026) |
| `0002_entries_published_read_indexes` | `forms_published_version_unique`: a unique index on `forms.published_version_id` where it is set | A published read joins the versions table on it, and a version is one entry's published one (read and publish speed RP1, 17 November 2026); every collection with drafts gets it from the table plan |
| `0003_publishing_purge_targets_cdn_id` | `purge_targets.zone_id` renamed `cdn_id` | It holds Cloudflare's zone, Fastly's service or Netlify's site, since the Fastly and Netlify purge drivers (batch C11, 17 November 2026) |
| `0004_plugin_manager_outbound_limits` | New table `plugin_outbound_limits` | An admin's tighter limit on a plugin's calls out to each host (decision 0008 point 3, batch C5, 17 November 2026) |
| `0005_plugin_manager_oauth` | `plugin_oauth_grants` (a trusted plugin's connected accounts, tokens sealed, `refreshing_until` the claim of one container's refresh) and `plugin_oauth_states` (connections started, bound to a session) | The OAuth2 client (decision 0049 point 9.9, batch C2, 17 November 2026) |
| `0006_errors_level` | `error_log.level`: `error` (the default, so every group already logged) or `warning` | A warning is listed and counted, never fires `new-error` and never makes a plugin unhealthy (decision 0019 point 2, phase C wave 1, 17 November 2026) |
| `0007_notify_channels` | New table `notify_channel_choices`; `notifications.sent_via` | Each person's choice of notify channels and the channels a message went through (decision 0049 point 9.6, batch C3, 17 November 2026) |
| `0008_notify_sent_via` | `notifications.channel` dropped | Replaced by `sent_via` (batch C3); a step of its own, so neither step is a rename |
| `0009_email_bulk_subscriptions` | A new table `email_bulk_subscriptions` (a plugin's list, an address, its status and the proof of consent, with the confirmation and unsubscribe tokens) and `email_log.kind` (`transactional` by default) | Bulk mail rules: double opt-in, one-click unsubscribe and suppression per list, with bulk mail kept apart from transactional mail (batch C4, 17 November 2026) |
| `0010_contacts` | New table `contacts`: the address (normalised, unique), `confirmed_at`, `language` and `account_id` (set to null when the account goes) | One contact per person, kept by core, which plugins' rows refer to instead of a bare address (decision 0053 point 6, batch C12b, 18 November 2026) |
| `0011_email_objections` | New table `email_objections`: `address_hash` (HMAC-SHA256 of an erased address, the key sealed in `provider_settings`) and `since` | An erased person's objection to list mail kept without a readable address (decision 0010 point 31.6, 18 November 2026) |
| `0012_mailing_lists` | Drops `email_bulk_subscriptions`; new table `mailing_list_subscriptions`: the same proof and tokens, `contact_id` (on delete restrict) instead of `address` | The bulk mail lists keyed to contacts in the business layer (decision 0055 points 7.1 and 7.12, batch EB1, 18 November 2026) |
| `0013_business_numbering_locations` | New tables `number_series` (`owner`, `series`, `year`, `last`: one row per series and year) and `locations` (a name, the address in columns, `main`, at most one main by a partial unique index) | The business layer's numbering and locations (decision 0055 points 7.7 and 7.3, batch EB2, 18 November 2026) |
| `0014_codes` | New table `codes`: `owner`, `purpose`, `subject`, `hash` (HMAC-SHA256, the key sealed in `provider_settings` row `codes`; unique per owner and purpose), `contact_id` (cascade), `expires_at`, `max_uses`, `uses`, `last_used_at`; `frontends.links_path` | Codes and signed links in the business layer (decision 0055 point 7.8, batch EB3, 18 November 2026) |
| `0015_build_hook_deliveries` | New table `build_hook_deliveries` (`frontend_id` on delete cascade or `plugin`, `status`, `attempts`, `reasons`, the answer, who asked, the builder's report); drops `frontends.last_rebuild_at`, `last_rebuild_ok`, `last_rebuild_error` | One delivery log of every build hook, a frontend's or a plugin's (decision 0017, batch ES5, 18 November 2026) |
| `0016_tax` | New type `vat_kind`; new tables `vat_rates` (`country`, `kind`, `rate`, `pending_rate`, `pending_from`) and `tax_settings` (one row: `vies`) | The business layer's tax: the business's VAT rates, moved from commerce, and the VIES switch (decision 0055 point 7.6, batch EB4, 18 November 2026) |
| `0017_fiscal_records` | New table `fiscal_records` (`owner`, `series`, `kind`, `number` unique per owner and series, `issued_at`, `kept_until`, `contact_id` on delete restrict, `content_type`, `size`, `sha256`, `body`) | The business layer's fiscal records (decision 0055 point 7.9, batch EB5, 18 November 2026) |
| `0018_terms_acceptances` | New table `terms_acceptances` (`owner`, `terms`, `version`, `text`, `contact_id` on delete restrict, `subject_type`, `subject_id`, `withdrawal`, `accepted_at`) | The business layer's terms acceptance (decision 0055 point 7.11, batch EB6+EB7, 18 November 2026) |
| `0019_team_users_auth_tables_apart` | New tables `auth_users` and `user_logins` (Better Auth's copy of a member or account by its id: address, name, `email_verified`, `image`, the team's `two_factor_enabled`), dropped from `team_members` and `users`; new type `team_link_kind` and table `team_links` (`kind`, `key`, `member_id`, `new_email`, `expires_at`) | Better Auth behind SHADE's own contract: replacing it touches the auth modules and one migration (decision 0006, batch AU1, 18 November 2026) |
| `0020_holds` | New type `hold_status`; new table `holds` (`owner`, `resource`, `quantity`, `starts_at` and `ends_at` with `during`, their generated `tstzrange` behind a GiST index, `holders`, `group`, `status`, `expires_at`, `confirmed_at`, `ended_at`) | The business layer's holds (decision 0055 point 7.5, batch E1b, 18 November 2026) |
| `0021_time_rules_holds_waitlists` | New type `hold_claim_status`; new tables `hold_claims` (`owner`, `resource`, `quantity`, `starts_at`, `ends_at`, `holder`, `group`, `status`, `offer_hold_id` on delete set null, `ended_at`) and `time_rules` (`owner`, `key` unique per owner, `rules`) | The business layer's waitlists and time rules (decision 0055 points 7.5 and 7.4, batch E1, 18 November 2026) |
| `0022_calendars_go` | Drops `calendar_bookings` and `calendars` | Core's calendars split (decision 0055 point 8, batch E1): a step of its own, so neither step is a rename |
| `0023_entry_imports_go` | Drops `entry_imports` | Entry import moved into the import plugin (decision 0005 point 15, batch E5, 18 November 2026): a step of its own, so neither step is a rename |
| `0024_team_member_runs` | New table `team_member_runs` (`plugin`, `member_id` on delete cascade) | Work a member starts in a trusted plugin's session route, finished later as them (decision 0050 point 11, batch E5, 18 November 2026) |
| `0025_forms_out` | Drops the built-in `forms` collection's tables, `form_submissions`, `form_plugin_connections` and `form_submission_deliveries` | Forms leave core for the forms plugin (decision 0049 point 3, batch E3a, 18 November 2026) |
| `0026_payments_to_plugin` | Table `payments` dropped | Payments leave core for the official payments plugin, which keeps its own table (batch E2, 18 November 2026; decision 0049 point 9.7) |
| `0027_notify_notification_methods` | Table `notify_channel_choices` is `notification_method_choices` (column `channel` is `method`); `notifications.sent_via` is `notifications.methods` | Notify's channels are notification methods (batch FO6a, 19 November 2026; decision 0056, decision 0049 point 9.6); no rows move |
| `0028_channels` | Tables `channels` and `channel_deliveries` | Channels: the team's chats plugins' messages go to (batch FO6a, 19 November 2026; decision 0056) |
| `0029_accounts_names_for_people` | `users`, `user_logins`, `user_sessions`, `user_accounts`, `user_verifications` and `user_memberships` become `accounts`, `account_logins`, `account_sessions`, `account_credentials`, `account_verifications` and `account_roles`; `auth_accounts` becomes `team_credentials`; `custom_roles` becomes `team_roles`; `release_items` becomes `release_entries`; the `user_id` columns become `account_id` (site) or `member_id` (team) | Names for people (batch AC1, 19 November 2026): the site side is accounts, the team side members, and Better Auth's login tables are credentials. Before 0.1.0 a plain generated migration, with no conversion of rows |
| `0030_team_login_tables` | `auth_users`, `auth_sessions`, `auth_verifications`, `auth_two_factors` and `auth_passkeys` become `team_logins`, `team_sessions`, `team_verifications`, `team_two_factors` and `team_passkeys` | Names for people (batch AC1b): the team's Better Auth tables are named for the team, as the accounts' are for accounts. Before 0.1.0 a plain generated migration, with no conversion of rows |
| `0031_organisations` | `organisations`, `organisation_members` (`rank`) and `organisation_invites` | Organisations group accounts (decision 0054, batch M4a): a customer company, club or school with an owner, managers and members, and invitations that last 7 days. New tables only |
| `0032_publishing_preview_shares_of_sets` | `preview_shares.release_id` (a foreign key to `releases`) becomes `plugin` and `subject`, indexed together | Version-set previews (batch E4 point 4, 19 November 2026): a share link shows a set its plugin gives (`previewSets`), core's releases as `core:releases`; a set that is gone shows nothing, so no foreign key. Before 0.1.0 a plain generated migration, with no conversion of rows |
| `0033_editorial_out` | Drops `scheduled_publications`, `review_requests`, `releases`, `release_entries` and `entry_outdated_translations` | Scheduled publish, review requests, releases and translation state leave core for the editorial plugin, which keeps its own tables, prefixed `editorial_` (decision 0049 point 3, batch E4, 19 November 2026): a step of its own, so neither step is a rename |
| `0034_upgrades_backup_id` | `upgrade_history.backup_id`: the backup taken before the upgrade's migrations, or null | The Updates card's history shows each upgrade with its backup (decision 0002 point 6, batch UP1, 24 November 2026) |
| `0035_plugin_staged_and_previous_packages` | New tables `plugin_staged_packages` (a package made for a later SHADE, with what was agreed to) and `plugin_previous_packages` (the version an update or a switch replaced, with its capability states) | Plugin updates: staged builds switched in at SHADE's start, and switching back one version while its data still fits (decision 0002 point 6, batch UP2, 24 November 2026) |
| `0036_plugin_manager_setup` | `plugin_setup`: one row once the first-run plugin step was gone through or skipped | The first-run step asks what the site is for once (decision 0007 point 10, batch RL1, 24 November 2026) |
| `0037_backup_secrets_copy` | `backup_secrets_copy`: one row, the owner's confirmation of a kept copy of APP_SECRET and the backup key, as a hash of both | Generated secrets are kept only on the server, so the owner confirms a copy apart from it (decision 0004 point 17, 28 November 2026) |
| `0038_team_member_appearance` | `team_members.appearance`: the theme a member chose for their own admin, null until saved | Themes as data (decision 0012 point 12, 1 December 2026) |
| `0039_team_member_pinned_pages` | `team_members.pinned_pages`: the admin pages a member pinned under the Inbox, in order, empty until pinned | Pinned pages in the admin sidebar (2 December 2026) |
| `0040_paths_address_summaries` | `public_paths.live`, `collection`, `slug`, `title`, `noindex`, `entry_published_at`, `entry_updated_at`: each address's summary and whether it is public now, kept by the follow; rows stored before it are offline until the next full follow | The address list read from the index (2 December 2026) |
| `0041_dashboard_modules_become_cards` | `dashboard_layouts.modules` is `cards` | The dashboard's modules are called cards, in the admin and in core's own names (2 December 2026) |
| `0042_settings_feature_switches_become_module_switches` | `feature_switches` is `module_switches` (the table behind the module switch; its primary key and foreign key renamed with it) | The feature switch is the module switch, keyed by module name (2 December 2026) |
| `0043_kernel_row_security_applied` | `row_security_applied`: one row, the hash of what the row-security step last wrote | The step is skipped when it would write the same, so a start takes no table's lock for nothing (decision 0019 point 8.2, 3 December 2026) |
| `0044_packages_tables_become_modules` | Every `plugin_*` table is `module_*` (`plugins` is `modules`, `untrusted_plugins` and `untrusted_plugin_settings` are `untrusted_modules` and `untrusted_module_settings`), every `plugin` column `module`, `actor_plugin` `actor_module`, `plugins_from`/`plugins_to` `modules_from`/`modules_to`, with their indexes and constraints | "Plugin" is "module" in stored names too, renamed in place (decision 0004 point 6, 4 December 2026) |
| `0045_package_names_in_history_and_views` | The upgrade history's `migrations` column default says `modules`, not `plugins`; the old narrow views `accounts_for_plugins`, `organisation_members_for_plugins` and `entry_trash_for_plugins` are dropped (they are `…_for_packages` now, made by the row-security step) | The rest of 0044's stored-name rename (decision 0019 point 8, 4 December 2026) |
| `0046_audit_log_action_index` | `audit_log_action_idx` on `audit_log.action` | The audit screen's action filter reads the recorded actions by a skip-scan over this index, not by a full scan of the log (RS4e, 3 December 2026) |
| `0047_references_index` | The kernel-owned `references` table: one row per reference a stored value holds (from entity, from id, field path, to entity, to id, whose copy — `latest` or `published`), with its indexes | "Who uses this?" is a lookup on this index instead of a scan of every collection; every write stores its references in its own transaction, and the `core:references-index` data migration fills it once (RS5f, 16 December 2026; decision 0008 point 9 as amended) |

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
- Just before 0.1.0 the history is squashed again into one baseline.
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
