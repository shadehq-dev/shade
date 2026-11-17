# Data migrations (background tasks)

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What a data migration is and why: [decision 0002 point 6.1](../../../docs/decisions/0002-an-instance-anywhere-docker-runs.md),
the copy step of expand and contract. The admin calls them background tasks. The manifest part is `dataMigrations`, with `dataTasks` read as its earlier name ([decision 0049](../../../docs/decisions/0049-what-belongs-in-core.md)
point 9.2). In the docs: [Background tasks](https://docs.shadehq.dev/run/updating-and-backups#background-tasks)
for admins and [Data migrations](https://docs.shadehq.dev/developers/plugins/background-and-services#data-migrations)
for plugin authors.

## How a task runs

- **Registered in code.** Core's with `registerDataMigration(name, { version, run, pauseMs? })` (id `core:<name>`), at
  import, beside the migration the task follows; a trusted plugin's in the manifest part `dataMigrations` (id
  `<plugin>:<name>`, `server/manifest.ts`). The types, the registry and the version rule are the kernel's
  (`shade/kernel/upgrades/data-migrations.ts`); this part is the runner. `run(ctx, { cursor, signal })` does one batch and answers
  `{ cursor, done, processed, total? }`.
- **Queued at start.** `queueDataMigrations`, from the worker's `startBackground` (`apps/api/src/bootstrap/worker.ts`) once
  start-up has the migrations and the plugins: a task the table does not have, or has at a lower version, gets its row
  (reset to the beginning) and its first batch.
- **A batch per job** of the queue `data-migrations.run` (`server/tasks.ts`, `runDataMigrationBatch`): in one transaction with the
  task's row locked (`for update skip locked`), skipped when the row is at another version, another batch count
  (`batches`) or not `pending`/`running`; the next batch is queued in the same transaction, `pauseMs` later, under the
  key `task:<id>`. A locked row, an older version of the task in this container, or a plugin that is off hands the
  job back for `DATA_MIGRATION_HAND_BACK_MS` (`QueueHandBack`), its try not counted and nothing marked on the task; a stop's abort rolls back and the queue gives the job back. A failing try records its number and
  error; past `DATA_MIGRATION_RETRIES` the queue's give-up marks the task `failed`.
- **Settings** (`server/manage.ts`): `listDataMigrations`, `pauseDataMigration` (takes back the waiting batch), `resumeDataMigration`
  and `retryDataMigration` (which marks the batch that gave up `retried`, so the feature's health no longer counts it),
  `features.manage`, audited as `data-migrations.<verb>`; the API's `GET /api/data-migrations` and
  `POST /api/data-migrations/:id/{pause,resume,retry}` (`apps/api/src/http/controllers/data-migrations.ts`); the card
  `admin/components/DataMigrationsCard.vue`, which looks again every 2 seconds while a task is pending or running.
- **Uninstalling a plugin** forgets its tasks' rows (`registerPluginOwnedData`, key `data-migrations`).

## Code

- `server/data-migrations.sql.ts`: `data_migrations`.
- `server/tasks.ts`: `runDataMigrationBatch`, the queue `dataMigrationQueue`, `queueDataMigrations` (on the kernel's registry).
- `server/manage.ts`: the Settings card's services, and `dataMigrationRecords` (every task's id, version and state, for
  `contractAfter` and the upgrade plan). `server/manifest.ts`: the manifest parts `dataMigrations` (with its earlier
  name `dataTasks`) and `contractAfter`.
- `shared/data-migrations.ts`: `DataMigrationView` and the states.

## Tests

- `shade/test/features/data-migrations/server/tasks.test.ts` (Postgres, with the example task in
  `shade/test/testing/fixtures/data-migrations.ts`): batches with the cursor carried over, a batch dropped mid-way and its
  job delivered again, one batch at a time across containers, a stop that rolls back and goes on, retries and failure
  with an admin's Retry (which clears the feature's health), pause and resume, a rolling update where an older
  container hands the batch back on the queue consumer many times and a newer one finishes it, a new version that runs again and an older one that does not, a wrong answer.
- `shade/test/features/data-migrations/server/manifest.test.ts`: the manifest part's checks, a plugin's task run as the
  plugin, waiting while the plugin is off, and forgotten on uninstall.
- `apps/api/test/sweep/access-table.ts`: the routes, admins only.
- `e2e/tests/data-migrations.spec.ts`, with the fixture plugin `backfill-probe`: the card's progress, Pause and Resume, a
  failed task's error and Retry, and the feature healthy again; the plugin is installed switched off, so its tasks
  run only while the spec has it on.
