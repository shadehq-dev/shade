# Data migrations (background tasks)

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What a data migration is and why: [decision 0004 point 6.1](../../../../docs/decisions/0004-an-instance.md),
the copy step of expand and contract. The admin calls them background tasks. The manifest part is `dataMigrations` ([decision 0002](../../../../docs/decisions/0002-what-belongs-in-core.md)
point 9.2). In the docs: [Background tasks](https://docs.shadehq.dev/run/updating-and-backups#background-tasks)
for admins and [Data migrations](https://docs.shadehq.dev/developers/modules/background-and-services#data-migrations)
for module authors.

The runner, its table `data_migrations`, the registry and the version rule are the kernel's
(`shade/kernel/upgrades/README.md`, decision 0019 point 1.1). This part of the operations module shows and steers the
tasks on Settings and registers the modules' manifest parts.

## Code

- `server/manage.ts` (Settings): `listDataMigrations`, `pauseDataMigration` (takes back the waiting batch),
  `resumeDataMigration` and `retryDataMigration` (which marks the batch that gave up `retried`, so the part's health no
  longer counts it), `modules.manage`, audited as `data-migrations.<verb>`, each in a transaction with the task's row
  locked (`lockDataMigration`, `updateDataMigration` of the kernel's runner). The API's `GET /api/data-migrations` and
  `POST /api/data-migrations/:id/{pause,resume,retry}` (`apps/api/src/http/controllers/data-migrations.ts`); the card
  `admin/components/DataMigrationsCard.vue`, which looks again every 2 seconds while a task is pending or running.
- `server/manifest.ts`: the manifest parts `dataMigrations` (a trusted module's tasks, id `<plugin>:<name>`) and
  `contractAfter`.
- `shared/data-migrations.ts`: `DataMigrationView` and the states (`pending`, `running`, `done`, `failed`, `paused`).

## Tests

- `shade/test/kernel/upgrades/data-migration-runner.test.ts` (Postgres) covers Pause, Resume and Retry with the runner.
- `shade/test/modules/operations/data-migrations/server/manifest.test.ts`: the manifest part's checks, a module's task run as the
  module, waiting while the module is off, and forgotten on uninstall.
- `apps/api/test/sweep/access-table.ts`: the routes, admins only.
- `e2e/tests/data-migrations.spec.ts`, with the fixture module `backfill-probe`: the card's progress, Pause and Resume, a
  failed task's error and Retry, and the part healthy again; the module is installed switched off, so its tasks
  run only while the spec has it on.
