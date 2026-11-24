# Updates

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The update preview and the update history on Settings, Updates (decision 0002 point 6, batch UP1), on the kernel's
upgrades (`shade/kernel/upgrades`: the plan, the history table). Updating an instance in the docs: [Updating and
backups](https://docs.shadehq.dev/run/updating-and-backups).

## Code

- **The release file** (`shared/release.ts`, `server/release-file.ts`): `ReleaseFile` (format 1: SHADE's version,
  core's migrations from the journal with each one's line from the migrations' README, and the operator steps of
  every release), at most `MAX_RELEASE_FILE_BYTES`. `buildReleaseFile` makes it from a migrations folder and the
  operator steps file (`docs/releases/operator-steps.json`, schema `OperatorSteps`); `readReleaseFile` reads an
  upload as untrusted data (size, JSON, the strict schema; VALIDATION `upgrades.errors.*`); `migrationNotes` reads the
  README's rows.
- **The preview** (`server/preview.ts`): `upgradeState(db)` reads the instance (core's applied stamps, the installed
  server packages through the plugin manager's `installedPackagesForPlan`, the data migrations' rows);
  `planUpdate(db, file, current)` hands both to the kernel's `upgradePlan` and adds the operator steps of the releases
  after `current` up to the file's (`stepsBetween`, a step naming plugins only where one of them is installed) and
  each migration's note. No actor, check or audit: the console runs it. `previewUpdate(ctx, text, current)` is the
  admin's: the check (`upgrades.preview`), then the upload read, the plan, and the audit entry `upgrades.preview` with
  the versions and what would be left out. Nothing is stored and nothing runs. Sandbox packages have no SHADE range and no migrations, so they are not in the plan.
- **The history** (`server/history.ts`): `listUpgradeHistory` (`upgrades.read`), the kernel's `upgrade_history`
  newest first, with the plugins that changed between a row's versions (`changedPlugins`) and the backup taken before
  its migrations (`backup_id`, from the `UpgradeBackup` port's `taken()`).
- **API**: `GET /api/upgrades` and `POST /api/upgrades/preview` (`{ text }`, the file's text), session only
  (`apps/api/src/http/controllers/upgrades.ts`).
- **Console**: `apps/api/src/console/update-preview.ts`: `update-preview [<file>] [--json]` previews from a file, or
  from this image's own release file (`MIGRATIONS_DIR`, `OPERATOR_STEPS_FILE`) against the database, compared with the
  last recorded upgrade's version; exit 2 when not ready. `--write <file>` writes this image's release file for a
  release.
- **Admin**: `admin/components/UpdatesCard.vue`, the card on Settings (`#updates`), for `upgrades.read`; the preview
  for `upgrades.preview`.
- Both actions are the admin role's only, never a token's (`admin`, `in-person`).

## Tests

- `shade/test/features/upgrades/server/release-file.test.ts`: the file made from core's real migrations and steps,
  the README's rows, refused steps, and every refusal of an upload (size, JSON, format, extra keys, empty steps, tags).
- `shade/test/features/upgrades/server/preview.test.ts` (Postgres): the steps between two versions, the preview's
  migrations, plugins left out by range and those that build on them, open data migrations, ready, `same` and
  `older`, the permission and the audit entry, and the history with the plugins that changed and the backup.
- `apps/api/test/console/update-preview.test.ts`: the command's output, exit codes, `--json`, `--write` and refusals.
- `e2e/tests/upgrades.spec.ts`: the card's history and a preview from a release file, and a file refused.
