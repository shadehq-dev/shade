# Exporting an instance

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Exporting an instance](https://docs.shadehq.dev/guide/users-and-security/exporting) in the docs is made of in the
code, and its tests. Decision [0003 point 11](../../../docs/decisions/0003-postgres-holds-records-redis-holds-work-in-flight.md), Part 1
(points 1 to 6); importing an export (point 7) and the WordPress importer (Part 2) are not built.

## Code

- **Code:** `shade/features/instance-export/` (management layer; uses the plugin manager).
  - `server/export.ts` — the services, as 0003 point 10's download and 0019 point 12's audit export: `instanceExportFactors`,
    `instanceExportPasskeyOptions`, `confirmInstanceExport` (the password and a second factor: a ticket for five
    minutes, bound to the admin and the session, used once; five tries in 15 minutes) and `startInstanceExport` (the
    ticket taken, a lease `instance.export` for one at a time, five a day, the snapshot opened, every file measured,
    then the audit entry and the email to every admin before the first byte; the body gives the snapshot and the lease
    back when it ends, fails or is dropped). `exportReadme` is the tar's `README.md`. Both refuse with CONFLICT (`instanceExport.errors.emailNotSetUp`) until email is set up, so every admin is always told; the factors say `email`.
  - `server/layout.ts` — `writeExport(ctx, sink, plugins)`: what goes where, in a fixed order, read only through
    `ctx.db`, so a second run writes the same files. `collections/`, `media/`, `forms/`, `team.ndjson`,
    `users.ndjson`, `settings.json`, `plugins/<name>/`. `mediaFileName` (safe, at most 100 bytes) and
    `pluginPathProblem` (a plugin's own paths).
  - `server/stream.ts` — `measure` (the first pass: bytes, NDJSON rows and SHA-256 of every file, nothing kept; a media
    original's existence only), `streamExport` (the second pass as tar entries through SHADE's tar writer,
    `kernel/tar.ts`: the README, every file checked against the first pass, then `manifest.json` with the hashes
    taken on the way). The writer pushes, the tar pulls; a push waits until its body was taken.
  - `server/manifest.ts` — the manifest part `export(ctx, write)` (trusted plugins only), `PluginExportWrite` and
    `PluginExportBody` (in the plugin SDK).
  - `shared/instance-export.ts` — `ConfirmInstanceExportInput`, `InstanceExportInput`, `InstanceExportFactors`,
    `InstanceExportManifest`, `InstanceExportFile` and `INSTANCE_EXPORT_FORMAT` (`shade-export/1`).
  - What each kind holds is an allow-list kept by its owner, behind its front door: `exportEntriesPage` and
    `collectionSchemaOf` (`entries/server/export-rows.ts`), `exportedMedia` (`media/server/export.ts`),
    `formsWithSubmissions`, `exportedSubmissions` and `formSubmissionsCsv` (`forms/server/export.ts`),
    `exportedTeamMembers` (`team/server/export.ts`), `exportedUsers` (`users/server/export.ts`), and `exportedPlugins`,
    `pluginSettingsWithoutSecrets`, `pluginTables`, `pluginOwnedRows` (`plugin-manager/server/export-data.ts`).
  - Action `instance.export` (`kernel/actions.ts`): the admin role only; never a custom role's (`team/shared/roles.ts`),
    a plugin's (`PLUGIN_FORBIDDEN_ACTIONS`), an automation token's (`AUTOMATION_FORBIDDEN_ACTIONS`) or MCP's.
  - Admin: `admin/components/InstanceExportCard.vue` on the Settings screen (under Backups), and
    `InstanceExportModal.vue`: the warning, signing in again, then a form post the browser saves as it streams.
- **API:** `apps/api/src/http/controllers/instance-export.ts`: `GET /api/instance/export/factors`,
  `POST /api/instance/export/options` (a passkey challenge), `POST /api/instance/export/confirm` (a ticket) and
  `POST /api/instance/export` (a form field `ticket`; the `.tar` with its exact `content-length`), session only.

## Tests

- `shade/test/features/instance-export/server/export.test.ts` (Postgres) — who may export; signing in again and the
  ticket (once, this admin); a whole export: the tar's size, every file's size and SHA-256 against `manifest.json`, an
  entry's published data with its draft, a media original as stored, a form's submissions as NDJSON and as the screen's
  CSV, the team, users and settings; no password hash, two-factor secret, backup codes, token, provider secret or
  visitor IP hash anywhere in it; the audit entry with its parts and the IP only hashed, before the first byte; one
  export at a time; a missing original listed instead of failing; five a day, a stopped one counted; a plugin's own
  files, the default for an untrusted one, paths refused, a file that differs the second time refused; safe names.
- `e2e/tests/instance-export.spec.ts` — the card and the dialog (warning, a wrong code, the form post that saves the
  file); the server refusing an admin without a second factor, a made-up ticket, and an editor.
- The access sweep (`apps/api/test/sweep/access-table.ts`) — the four routes for every kind of caller.

## Behaviour in detail

- **Two passes, one snapshot.** A tar header gives a file's size first, the export holds no file whole, and the API's
  `/tmp` is a small tmpfs: every file but the media originals is written twice from one read-only `repeatable read`
  transaction, measured, then streamed and checked. A plugin's `export` runs twice too, and must write the same files.
- **Media.** A media original's size is the library's; it is read once (whole: the files port has only `get`) and hashed
  while it streams, so `manifest.json` comes last. An original not in storage is listed in `missingMedia`; one whose
  size differs from the library's ends the stream with an error.
- **Left out** (decision 0003 point 11.3): password hashes, sessions, passkeys, two-factor secrets, tokens, preview tokens,
  webhook signing secrets, settings marked secret, the visitor IP hashes of submissions, the environment, Redis, the
  audit and error logs, entry history and media variants.
