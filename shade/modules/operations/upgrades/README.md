# Updates

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The update preview and the update history on Settings, Updates (decision 0004 point 6, batch UP1), and the opt-in
update notice (decision 0001 point 10, batch UP3), on the kernel's
upgrades (`shade/kernel/upgrades`: the plan, the history table). Updating an instance in the docs: [Updating and
backups](https://docs.shadehq.dev/run/updating-and-backups).

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the operations module’s actions
  `upgrades.read` and `upgrades.preview` (`defineModulePermissions`), gathered in `shade/exports/permissions.ts`;
  `maintenance.manage` is the settings module’s, where maintenance mode is switched.
- **The release file** (`shared/release.ts`, `server/release-file.ts`): `ReleaseFile` (format 1: SHADE's version,
  core's migrations from the journal with each one's line from the migrations' README, and the operator steps of
  every release), at most `MAX_RELEASE_FILE_BYTES`. `buildReleaseFile` makes it from a migrations folder and the
  operator steps file (`docs/releases/operator-steps.json`, schema `OperatorSteps`); `readReleaseFile` reads an
  upload as untrusted data (size, JSON, the strict schema; VALIDATION `upgrades.errors.*`); `migrationNotes` reads the
  README's rows. A release's operator-steps entry may carry `needsMaintenance: true` (a breaking release): `shade update`
  reads it from the new image's copy of the steps file and refuses without `--maintenance` (`deploy/README.md`).
- **The preview** (`server/preview.ts`): `upgradeState(db)` reads the instance (core's applied stamps, the installed
  server packages through the module manager's `installedPackagesForPlan`, the data migrations' rows);
  `planUpdate(db, file, current)` hands both to the kernel's `upgradePlan` and adds the operator steps of the releases
  after `current` up to the file's (`stepsBetween`, a step naming modules only where one of them is installed) and
  each migration's note. No actor, check or audit: the console runs it. `previewUpdate(ctx, text, current)` is the
  admin's: the check (`upgrades.preview`), then the upload read, the plan, and the audit entry `upgrades.preview` with
  the versions and what would be left out. Nothing is stored and nothing runs. Staged server packages (`stagedPackagesForPlan`) count as the target's modules. Sandbox packages have no SHADE range and no migrations, so they are not in the plan.
- **The history** (`server/history.ts`): `listUpgradeHistory` (`upgrades.read`), the kernel's `upgrade_history`
  newest first, with the modules that changed between a row's versions (`changedModules`) and the backup taken before
  its migrations (`backup_id`, from the `UpgradeBackup` port's `taken()`).
- **The update notice** (`shared/notice.ts`, `server/notice.ts`, batch UP3): `UpdateFeed` (format 1: `releases`, each
  a `version`, an optional `date` and an https `notes` address; strict, at most `MAX_UPDATE_FEED_BYTES`).
  `updateNotice(ctx, { feedUrl, current })` (`upgrades.read`): without a feed (`SHADE_UPDATE_FEED_URL` unset, the
  default) it asks nobody; with one, a plain GET through `guardedFetch` under the breaker of owner `upgrades` (https,
  public addresses, 5 seconds), its answer or failure kept six hours per container (`UPDATE_FEED_KEPT_MS`), and the
  newest listed release newer than `current`, pre-releases left out, or the problem (`unreachable`, `invalid`). It
  never downloads anything. `setUpdateFeedSeams` stands in for the network in tests.
- **API**: `GET /api/upgrades`, `GET /api/upgrades/notice` and `POST /api/upgrades/preview` (`{ text }`, the file's
  text), session only (`apps/api/src/http/controllers/upgrades.ts`).
- **Console**: `apps/api/src/console/update-preview.ts`: `update-preview [<file>] [--json]` previews from a file, or
  from this image's own release file (`MIGRATIONS_DIR`, `OPERATOR_STEPS_FILE`) against the database, compared with the
  last recorded upgrade's version; exit 2 when not ready. `--write <file>` writes this image's release file for a
  release.
- **Admin**: `admin/components/UpdatesCard.vue`, the card on Settings (`#updates`), for `upgrades.read`: the notice
  (off, a newer release with its notes, up to date, or the feed's problem) and the history; the preview for
  `upgrades.preview`.
- Both actions are the admin role's only, never a token's (`admin`, `in-person`).

## Tests

- `shade/test/modules/operations/upgrades/server/release-file.test.ts`: the file made from core's real migrations and steps,
  the README's rows, refused steps, and every refusal of an upload (size, JSON, format, extra keys, empty steps, tags).
- `shade/test/modules/operations/upgrades/server/preview.test.ts` (Postgres): the steps between two versions, the preview's
  migrations, modules left out by range and those that build on them, open data migrations, ready, `same` and
  `older`, the permission and the audit entry, and the history with the modules that changed and the backup.
- `shade/test/modules/operations/upgrades/server/notice.test.ts`: no call without a feed, the permission, the newest newer
  release without pre-releases, a plain GET, the six hours kept, refused feeds, unreachable ones (an error status, no
  connection, over the cap) and an address inside the network.
- `apps/api/test/config.test.ts`: `SHADE_UPDATE_FEED_URL` unset by default and https only.
- `apps/api/test/console/update-preview.test.ts`: the command's output, exit codes, `--json`, `--write` and refusals.
- `e2e/tests/upgrades.spec.ts`: the notice while it is off, the card's history and a preview from a release file, and a file refused.
