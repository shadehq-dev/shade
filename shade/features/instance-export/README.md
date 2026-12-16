# Exporting an instance

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Exporting an instance](https://docs.shadehq.dev/guide/people-and-security/exporting) in the docs is made of in the
code, and its tests. Decision [0007 point 11](../../../docs/decisions/0007-postgres-and-redis.md), Part 1
(points 1 to 6), and the content export without people and its import (point 12); importing an instance's export
(point 7) and the WordPress importer (Part 2) are not built.

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the export module’s actions
  `instance.export` and `instance.import` (`defineModulePermissions`), gathered in `shade/exports/permissions.ts`.
- **Code:** `shade/features/instance-export/` (the `export` module; uses the module manager).
  - `server/export.ts` — `instanceDataProducer`, the kind `instance` of the one way a copy of the instance's data
    leaves it (the team's `server/take-data.ts`: signing in again, the ticket, one at a time and five a day, the audit
    entry `data.taken` and the email to every admin). It takes no options; it opens the snapshot and measures every
    file, then gives the audit entry its `parts` and the email (`alerts.instance-exported`) its size and counts; the
    body gives the snapshot back when it ends, fails or is dropped. `exportReadme` is the tar's `README.md`.
  - `server/layout.ts` — `writeExport(ctx, sink, plugins)`: what goes where, in a fixed order, read only through
    `ctx.db`, so a second run writes the same files. `collections/`, `media/`, `team.ndjson`,
    `accounts.ndjson`, `settings.json`, `modules/<name>/`. `mediaFileName` (safe, at most 100 bytes) and
    `modulePathProblem` (a module's own paths).
  - `server/stream.ts` — `measure` (the first pass: bytes, NDJSON rows and SHA-256 of every file, nothing kept; a media
    original's existence only), `streamExport` (the second pass as tar entries through SHADE's tar writer,
    `kernel/tar.ts`: the README, every file checked against the first pass, then `manifest.json` with the hashes
    taken on the way). The writer pushes, the tar pulls; a push waits until its body was taken.
  - `server/content.ts` — `startContentExport`, point 12: the console's `export --content`. The same snapshot, layout
    (`writeExport` with `scope: 'content'`: no `team.ndjson` or `accounts.ndjson`, and of each module only
    `settings.json` without secrets), measuring and streaming; `via: 'cli'` only; audited `instance.export` with
    `scope: 'content'`; its own README (`contentExportReadme`). `manifestFor` (in `export.ts`) makes both exports'
    `manifest.json`, with its `scope`.
  - `server/import.ts` — `importContent`, point 12: the console's `import --content`. A `ContentImportSource` (the
    tar's paths, sizes and bytes); every file checked against the manifest, the modules, the collections' schema files
    and emptiness before anything is written; then one transaction through the owners' services: `importMedia`
    (media), `updateSettings`, each provider's `importSettings`, `updateEmailTemplate`, `importEntryShell` and `importEntryContent`
    (entries, `entries/server/import-rows.ts`), `updateModuleSettings`; a setting its service refuses is named in
    `settingsLeft`. Action `instance.import`; audited as a whole; `followPublicPaths` after.
  - `server/manifest.ts` — the manifest part `export(ctx, write)` (trusted modules only), `ModuleExportWrite` and
    `ModuleExportBody` (in the module SDK).
  - `shared/instance-export.ts` — `InstanceExportScope`,
    `InstanceExportManifest`, `InstanceExportFile` and `INSTANCE_EXPORT_FORMAT` (`shade-export/2`).
  - What each kind holds is an allow-list kept by its owner, behind its front door: `exportEntriesPage` and
    `collectionSchemaOf` (`entries/server/export-rows.ts`), `exportedMedia` (`media/server/export.ts`),
    `exportedTeamMembers` (`team/server/export.ts`), `exportedAccounts` (`accounts/server/export.ts`), and `exportedModules`,
    `moduleSettingsWithoutSecrets`, `moduleTables`, `moduleOwnedRows` (`packages/server/export-data.ts`).
  - Action `instance.export` (`kernel/actions.ts`): the admin role only; never a custom role's (`team/shared/roles.ts`),
    a module's, a token's or MCP's (classes `admin`, `in-person` and `reauth`; `CEILINGS`).
  - Admin: `admin/components/InstanceExportCard.vue` on the Settings screen (under Backups), which opens the admin app's
    `TakeDataModal` (kind `instance`) with the warning: signing in again, then a form post the browser saves as it
    streams.
- **Console:** `apps/api/src/console/export.ts` (`export --content --out <file>|-`) and `import.ts`
  (`import --content <file>`, read through `tarFileSource` in `tar-source.ts`), with
  `apps/api/src/console/modules.ts` (`loadConsoleModules`: the installed modules without starting them; it names those
  that could not be loaded or are on but not installed, and the command refuses then).
- **API:** `/api/instance/data/instance/factors`, `…/options` (a passkey challenge), `…/confirm` (a ticket) and
  `POST /api/instance/data/instance` (a form field `ticket`; the `.tar` with its exact `content-length`), session only
  (`apps/api/src/http/controllers/take-data.ts`).

## Tests

- `shade/test/features/instance-export/server/export.test.ts` (Postgres) — who may export; signing in again and the
  ticket (once, this admin); a whole export: the tar's size, every file's size and SHA-256 against `manifest.json`, an
  entry's published data with its draft, a media original as stored,
  the team, accounts and settings; no password hash, two-factor secret, backup codes, token, provider secret or
  visitor IP hash anywhere in it; the audit entry with its parts and the IP only hashed, before the first byte; one
  export at a time; a missing original listed instead of failing; five a day, a stopped one counted; a module's own
  files, the default for an untrusted one, paths refused, a file that differs the second time refused; safe names.
- `shade/test/features/instance-export/server/content.test.ts` (Postgres) — a content export: the files and their
  hashes, an entry with its draft, the settings and a module's settings without their secrets, the audit entry; the team,
  accounts, a token, a password hash, provider and module secrets and a visitor IP hash seeded and found
  nowhere in it; refused from anywhere but the console and to an editor.
- `shade/test/features/instance-export/server/import.test.ts` (Postgres) — an export of one instance loaded into an
  empty other, whose own export then holds the same entries (but list items' ids), media and settings: drafts,
  another language, a relation, the singleton; a provider's settings its service refuses left and named; a changed
  byte, an extra file and an instance's export refused before anything is written; an instance with content, a caller
  outside the console and an editor refused.
- `apps/api/test/console/export.test.ts` and `import.test.ts` — the commands' arguments, their refusal while a module
  is missing, their output.
- `e2e/tests/take-data.spec.ts` (its second part) — the card and the dialog (warning, a wrong code, the form post that saves the
  file); the server refusing an admin without a second factor, a made-up ticket, and an editor.
- The access sweep (`apps/api/test/sweep/access-table.ts`) — the four routes for every kind of caller.

## Behaviour in detail

- **The layout** (decision 0007 point 11.2). A `README.md` first, saying what each file holds and what is left out, then:
  `collections/<slug>.schema.json` (`slug`, `labels`, `description`, `singleton`, `drafts`, `titleField`, `slugField`
  and `fields` as declared) and `collections/<slug>.ndjson`, one entry a line with `id`, `status`, `createdAt`,
  `updatedAt`, `publishedAt`, `data` (the published version in the default language, or the working copy when nothing
  is published or the collection has no drafts), `translations` (each other language's text as stored, never filled in
  from the default), `draft` (only when the working copy differs), relations and media as ids; current versions only,
  `createdBy` and `updatedBy` left out. `media/media.ndjson` (id, filename, type, size, `alt` by language code) and
  `media/files/<id>/<filename>`, the originals only, the name made safe and cut to 100 bytes with its extension kept.
  `team.ndjson` (`id`, `name`, `email`, `role`, `customRole`, `active`, `createdAt`, `lastSeenAt`) and
  `entities/<module>/<entity>.ndjson` (RS5d): every registered entity written from its declaration — one row a line
  with `id`, `data` (the fields in declaration order, a reference by the id it points at) and its times; the accounts,
  their roles, the organisations and their members register themselves from the accounts module, so the export never
  imports it. A content export holds only the entities that hold no personal data. The manifest's `personal` marks each
  entity file's personal fields. `settings.json`: the site's settings and each registered provider's without
  secrets; core's own rows (alerts, retention, backups) left out. No `forms/` section: a form's submissions are the forms
  module's own table and travel as a module's data does (its inbox has its own CSV export). `modules/<name>/` for every
  installed module, on or off. `manifest.json`, last: format `shade-export/2`, its `scope`, SHADE's version, the admin's
  address (or the API's) with the site's `siteUrl`, the language codes and the default, when it was made, each module
  with its version, whether it is trusted and whether it is on, every file with its rows (null for non-NDJSON) and
  SHA-256 in tar order, `missingMedia`, and the personal fields of each entity file (`personal`, empty for a content
  export). The file is named `<host>-export-<day>.tar`.
- **A module's folder** (point 11.4). Without the manifest part `export`: `settings.json` (without its secret
  settings), `tables/<table>.ndjson` for its own tables (read in pages by `ctid`) and `core/<table>.ndjson` for what core
  keeps for it (kv, private files, roles and the rest, as uninstall's backup reads them); its collections are already
  under `collections/`. With it, `export(ctx, write)` runs as the module (`asModule`) in the snapshot, twice;
  `write(path, body)` takes a relative path of plain parts (at most 120 characters, no `..`, each path once) and a
  string, bytes or an iterable of either. An untrusted module with the part is refused at load.
- **Who** (point 11.5). Never with a token (`assertInPerson`); the routes take a session only. The audit entry
  `data.taken` (kind `instance`, target type `instance`) carries `bytes`, `parts` (counts of files, collections, entries,
  media, missing media, team members, accounts and organisations, and the modules' names) and `ipHash`; the email carries the size and
  the counts.
- **Size.** The API carries the export's bytes: a few gigabytes take as long as the connection needs, and the limits are
  per instance and per day, not per size. A large export holds one read-only transaction open while it streams. The
  API's only writable disk is a 64 MB tmpfs.
- **The content export** (point 11.12). `node console/export.mjs --content --out <file>`, or `--out -` for stdout with
  the log on stderr (as `docker exec … > content.tar` needs: the API's `/tmp` is small); `scope: "content"` in
  `manifest.json` (the admin's download says `"instance"`). Its `settings.json` holds the wording admins gave core's
  emails (decision 0013 point 23); forms' definitions are the forms module's `forms-forms` collection. The console loads
  the installed modules as the API does, without migrating, serving or starting them (an untrusted module's manifest
  only, its code refused). Its import counts an instance as empty with no entries in any collection and no media;
  `importMedia` runs every upload check, strips metadata and makes the variants again, keeping ids, names and times;
  each provider's settings go through its own update service (Dimitri's choice of 14 November 2026). Entries come in
  two passes (`importEntryShell`, then `importEntryContent`), since relations are foreign keys and entries point at
  each other; the published version and the draft become two versions, and items of lists get new ids. No hook runs per
  entry. Modules are not switched on: the command names those the export says were on. Media files a failed import
  stored stay in storage: start again from an emptied instance.
- **Two passes, one snapshot.** A tar header gives a file's size first, the export holds no file whole, and the API's
  `/tmp` is a small tmpfs: every file but the media originals is written twice from one read-only `repeatable read`
  transaction, measured, then streamed and checked. A module's `export` runs twice too, and must write the same files.
- **Media.** A media original's size is the library's; it is read once (whole: the files port has only `get`) and hashed
  while it streams, so `manifest.json` comes last. An original not in storage is listed in `missingMedia`; one whose
  size differs from the library's ends the stream with an error.
- **Left out** (decision 0007 point 11.3): password hashes, sessions, passkeys, two-factor secrets, tokens, preview tokens,
  webhook signing secrets, settings marked secret, the environment, Redis, the
  audit and error logs, entry history and media variants; also API and service tokens, `APP_SECRET`,
  `SHADE_BACKUP_KEY`, storage keys and focal points. Private files come only through their module's part.
