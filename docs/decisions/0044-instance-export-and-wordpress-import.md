# 0044 — Exporting an instance, and importing from WordPress

**Status: Accepted** (11 November 2026; proposed the same day). Part 1's export (points 1 to 6) built (11 November 2026; see *As built*); point 7 and Part 2 later (see *Order*). Builds on [0001](0001-what-shade-is.md) (point 7: a client can always leave),
[0035](0035-backups-with-a-tested-restore.md) and [0040](0040-downloading-a-backup-from-the-admin.md) (backups and
downloading one), [0018](0018-privacy-and-the-european-market.md) (point 3: find, export and erase per person),
[0005](0005-collections-fields-languages-and-media.md) (collections, languages, media),
[0007](0007-trusted-and-untrusted-plugins.md), [0008](0008-one-capabilities-declaration.md) and
[0010](0010-services-shade-gives-plugins.md) (plugins and what they may do), [0013](0013-website-editing-is-an-official-plugin.md)
and [0014](0014-pages-are-a-typed-node-tree.md) (the website plugin, pages as a node tree). It amends 0001 point 7
(the export joins the dump) and 0013 point 20 (a server entry for redirects) in the pull requests that build it.

## Context
A client who leaves gets "a dump of their database" (0001 point 7). Since 0035 and 0040 that dump is an encrypted
backup: `pg_dump` plus the media tar, opened only with `SHADE_BACKUP_KEY` and only by SHADE's restore command. It
brings an instance back. It does not let a client, a spreadsheet or another system read their content.

What exists today, in the code:
- **Per person**: `findPersonalData`, `exportOwnPersonalData` and `erasePersonalData`
  (`shade/features/privacy/server/privacy.ts`), fed by each part's `server/kept-data.ts` and a plugin's manifest part
  `personalData`. The admin's download is made in the browser as JSON.
- **Per plugin**: `exportPluginData` (`shade/features/plugin-manager/server/turn-off.ts`): settings without secrets,
  every row of its tables, its collections' entries and what core keeps for it (`pluginOwnedData`), as one JSON file
  (`GET /api/plugins/packages/:name/export`; untrusted: `/api/plugins/uploads/:name/export`). `plugins.manage`, audited
  `plugins.export`. It holds everything in memory.
- **Per form**: submissions as CSV (`exportFormSubmissions`, `shade/features/forms/server/forms.ts`;
  `GET /api/forms/:id/submissions.csv`), with `collections.forms.read`.
- **Nothing for a whole instance, and no import of any kind.** No route, console command or service imports entries,
  media or users. No XML or zip library is a dependency of `shade` or `apps/api`.

The data has shapes an export must keep: an entry's default language is in its own columns and every other language in
`<table>_locales` (`shade/features/entries/server/translations.ts`); a json field (a page's tree) holds every language
itself (0014 point 4). Rich text is a JSON document, not HTML (`shade/fields/richtext/shared.ts`). Media have alt text
per language (`media_locales`, `shade/features/media/server/media.sql.ts`); variants can be made again.

WordPress is where most clients come from. The website plugin keeps `website-pages` (a `content` tree, checked by
`website:tree`), `website-posts` (title, slug, date, excerpt, image, rich text `body`, SEO), `website-navigation`
(12 items, one level of 20 children) and redirects in its own table `website_redirects`
(`plugins/website/shared/collections.ts`, `server/website.sql.ts`). Posts have no categories, tags or author. A trusted
plugin may already create entries and upload media (`createEntry`, `uploadMedia` in `shade/plugin-sdk/server.ts`) and
call the address of one of its settings (`network.fromSettings`, `shade/features/plugin-manager/server/network.ts`)
under the outbound rules (`shade/kernel/outbound.ts`: public addresses, pinned, redirects checked, 10 seconds, 5 MB).

## Decision
**Order** (amended 11 November 2026). The export (points 1 to 6) is built before the first release: it is what makes
0001 point 7 true without SHADE, since only SHADE can restore a backup. The import of an export (point 7) waits until
moving between hosts needs more than a restore. Part 2 waits for a survey of the WordPress sites of actual clients,
which likely run more than plain WordPress: a page builder (Elementor, Divi, WPBakery), whose pages the REST API gives
only as rendered HTML; ACF fields and custom post types, which appear in the REST API only when each is set to; WooCommerce,
with its own API, whose products belong to the commerce plugin; Yoast or Rank Math SEO data; and WPML or Polylang.
Points 8 to 11 are rewritten around what the survey finds before Part 2 is built.

### Part 1: exporting an instance
1. **A readable export beside the backup, not instead of it.** One `.tar` file (Windows and macOS open it), streamed by
   the API, written by SHADE's own small tar writer: the one the backup download of 0040 uses, so no new dependency.
   It brings an instance's content to another system; the backup (0035) brings the instance back.
2. **Its layout.** JSON a person can read; NDJSON where there can be many rows, so nothing is held in memory:
   - `manifest.json`: format `shade-export/1`, SHADE's version, the instance's address, the languages and the default,
     when it was made, the installed plugins and versions, and every file with its rows and SHA-256;
   - `collections/<slug>.schema.json` (the fields, as the collection declares them) and `collections/<slug>.ndjson`: one
     entry a line, with id, status, the published data and the draft when they differ, `translations` per language,
     relations and media as ids, created and updated times. Only the current versions, not the history;
   - `media/media.ndjson` (id, filename, type, size, alt per language, folder) and `media/files/<id>/<filename>`, the
     originals only;
   - `forms/<form>.ndjson`, and the same submissions as `forms/<form>.csv` from `exportFormSubmissions`;
   - `team.ndjson` and `users.ndjson`: name, address, roles, created and last seen;
   - `settings.json`: the site's settings and each provider's, without secrets;
   - `plugins/<name>/`: what point 4 gives.
3. **What is left out, by an allow-list per kind** (a new column is out until someone adds it): password hashes,
   sessions, passkeys, two-factor secrets, API and service tokens, preview tokens, webhook signing secrets, every
   setting a plugin or provider marks secret, `APP_SECRET`, `SHADE_BACKUP_KEY`, the environment, Redis, the audit log,
   the error log and media variants. Private files (`files`, kept in Postgres) come only through their plugin's part.
4. **Plugins: a manifest part `export`.** Without it a plugin's folder holds what `exportPluginData` gathers today
   (settings without secrets, its tables as NDJSON, core-kept data); its collections are already under `collections/`.
   A trusted plugin may give `export(ctx, write)` instead, writing files of its own shape under its folder (orders as
   CSV, say), and `import(ctx, read)` for point 7. Untrusted plugins get the default only.
5. **Who.** A new action `instance.export`, for the admin role only, that no custom role can be given. Signing in again
   first (password and second factor, a five-minute ticket used once, as 0040 point 2), and never with a token
   (`assertInPerson`). One export at a time per instance, five a day, as 0040 point 6.
6. **Seen by every admin.** Audited (`instance.export`: who, size, IP address, which parts) and emailed to every admin,
   as 0040 point 5. The screen says plainly that the file is not encrypted and holds personal data.
7. **An import of the same format, on the server.** A console command, `node console/import.mjs <file>`, into an empty
   instance only, with the same plugins installed: hashes checked against the manifest first, ids kept, collections'
   fields compared with the schema files (a mismatch stops before anything is written), media uploaded through the
   media service again. Team members and users come back without passwords and get a link to set one. Like a restore,
   it lists the erasures (`privacy.erase`) on the old instance after the export was made, if it can read them.

### Part 2: importing from WordPress
8. **An official trusted plugin, `wordpress-import`**, in its own repository. Not core (0007 point 3: core never knows a
   plugin, and the target is the website plugin's) and not inside the website plugin (most instances never need it; it
   is uninstalled after the move). It depends on `@shadestack/plugin-website` and builds trees with its SDK.
9. **WordPress's REST API first.** It answers JSON, so the importer needs no new dependency. Published pages, posts,
   media, categories, tags and authors come from its public endpoints. Drafts and menus need an application password:
   the admin makes one in WordPress, pastes it into a secret setting (sealed with the vault, sent only to the site's
   origin over https), and is told to revoke it after the move. The site's address is a setting
   (`network.fromSettings`), and only URLs on that origin are fetched, through `pluginFetch`; other hosts are listed,
   never fetched. WordPress's own export file (WXR) is a later source, for sites whose REST API is switched off, once
   an XML parser is approved as a dependency.
10. **What goes where**, always as drafts; an editor publishes, so the accessibility check (0016) runs as usual:
    - pages → `website-pages`: the HTML parsed into `element` and `text` nodes in the default language, through the
      tree builders, and saved like any page, so `website:tree` and `validateTree` (0014 point 5) decide. Never an
      `embed` node;
    - posts → `website-posts`: the HTML into rich text (headings, lists, links, quotes, code), the featured image as
      `image`, excerpt and date kept;
    - attachments → `uploadMedia`, with the alt text; references in pages and posts become media ids;
    - the primary menu → `website-navigation` (deeper levels flattened, extras listed);
    - each old permalink that changes → a 301 redirect to the new path, through a new server entry of the website
      plugin (`@shadestack/plugin-website/server`, `addRedirect`), not its table;
    - categories, tags and authors: see question 3; WordPress users never become team members or users.
    Shortcodes, unknown blocks and anything the checks refuse become plain text or are dropped, and are listed.
11. **A dry run, then batches.** The dry run gives a report first (counts, what will be dropped, URLs on other hosts).
    Running it queues jobs of 25 items, as the team member who started it (`forPlugin`), so their collection rights
    apply. A table maps WordPress ids to entries, so a second run updates instead of duplicating. Action
    `wordpress-import.run`, admin only by default, audited per run.

## Rejected alternatives
- **The backup as the only way out.** It needs SHADE and the key to read; a client's next system needs neither.
- **One JSON file per instance, or CSV everywhere.** One file cannot stream; CSV cannot hold rich text, trees,
  languages or repeaters. CSV stays where it already is: form submissions.
- **Exporting every table as it is.** It would carry hashes and secrets, and a new column would leak by default.
- **An import by upload in the admin.** Gigabytes through the admin time out, and filling an instance is not for a
  stolen session (as 0040 rejects restoring in the admin).
- **The WordPress importer in core.** Core would name the website plugin's collections, which 0007 point 3 forbids.
- **Keeping WordPress HTML as an `embed` or as HTML in rich text.** It brings scripts, inline styles and broken markup
  past every check; parsing into nodes keeps the gate in one place.
- **The WXR file first.** It needs no credential, but reading it needs an XML parser, a new dependency, and parsing XML
  safely (external entities, entity bombs) is a risk of its own. Kept for later, for sites without the REST API.
- **A `.zip` export.** It needs a zip library; a `.tar` opens on Windows and macOS too, and SHADE writes it itself.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A stolen admin session exports everyone's data | Sign in again (password and second factor, five-minute ticket); no tokens; audited and emailed to all admins; five a day | `shade/test/features/instance-export/server/export.test.ts`, `e2e/tests/instance-export.spec.ts`, the access sweep |
| Secrets or password hashes in the export | An allow-list of columns per kind; plugin settings marked secret stripped by core | `shade/test/features/instance-export/server/export.test.ts` (a fixture with known secrets, searched for in the export) |
| An export left on a laptop | Not encrypted by design; the screen and the email say so; the encrypted backup stays the way to keep a copy | none |
| An erased person coming back through an import | The import lists erasures made after the export, as restore does | to be built |
| A changed export file given to the import | Every file's SHA-256 against the manifest before anything is written; an empty instance only | to be built |
| Scripts or event attributes in imported HTML | Parsed into tree nodes and rich text through allow-lists; `validateTree` refuses `script`, `on*`, `javascript:` and `srcdoc`; no `embed` nodes | `packages/tree/test/{validate,validate.rules,urls}.test.ts`; the importer's own to be built |
| A hostile WordPress site answering the REST API (huge or malformed JSON, redirects elsewhere) | `pluginFetch`'s size cap and redirect checks; each item checked against a schema before it is used | to be built |
| The application password leaking | A secret setting sealed with the vault, sent only to the site's origin over https, never in the audit or error log; the admin is told to revoke it after the move | to be built |
| SSRF through media URLs in the file | Only the origin of the site setting, through `pluginFetch`: public addresses, pinned, redirects checked hop by hop | `shade/test/kernel/outbound.test.ts`, `shade/test/features/plugin-manager/server/network.test.ts` |
| A harmful media file (SVG with script, a disguised type) | `uploadMedia` sniffs the type, checks SVG and applies the size limits | `shade/test/features/media/server/{media,svg,sniff}.test.ts` |
| Imported redirects sending visitors elsewhere | Redirects made only from old permalinks to paths on the site | to be built |

## Consequences
- 0001 point 7 becomes real for content: a client leaves with files any developer can read, beside the backup.
- Plugins can opt in to a readable shape; without it they still appear, as their raw tables.
- A large export holds one read-only, repeatable-read transaction open while it streams, so the files agree.
- Two new actions (`instance.export`, `wordpress-import.run`), a manifest part (`export`), a console command, an
  email, an official plugin and a server entry in the website plugin. No new dependency: the tar writer is SHADE's own
  (shared with 0040) and the REST API answers JSON. Reading WXR files later needs an XML parser, asked for then.
- The 5 MB answer cap of `kernel/outbound.ts` stops larger WordPress media; see question 5.

## Answered (11 November 2026)
Dimitri accepted every proposed answer on 11 November 2026. Asked how this could be built without waiting on new dependencies, the record was changed before accepting: the export is a `.tar` SHADE writes itself (shared with 0040), and the WordPress importer starts from the REST API, which answers JSON (point 9). Neither needs a new dependency.

1. **The audit log and entry history in the export?** [No: the backup holds them; the export is current content.]
2. **The import of an export: console only, into an empty instance?** [Yes, as restore; an admin upload later if asked.]
3. **Categories, tags and authors on posts?** [The website plugin adds a categories collection, tags and an author
   text field to posts in its own pull request first; until then the importer lists them and redirects their archives
   to the posts' page.]
4. **WordPress translations (WPML, Polylang)?** [Not in the first version; the default language only, listed.]
5. **Media over 5 MB?** [`pluginFetch` takes a per-call limit up to the media upload limit, for trusted plugins only;
   amends 0008 point 3.]
6. **Is the export for admins only, with no custom role?** [Yes, as `backups.download`.]

### Delayed or declined, and why
- Changed from the proposal: no new dependency. A `.tar` instead of a `.zip`, and the REST API instead of the WXR file first.
- Delayed: the WXR file, for sites whose REST API is switched off, until an XML parser is approved as a dependency.
- Delayed: importing an export by upload in the admin. Console only until someone asks; gigabytes through the admin time out.
- Delayed: WordPress translations (WPML, Polylang). The first version imports the default language and lists the rest.
- Delayed: categories, tags and authors, until the website plugin adds them in its own pull request. Until then they are listed and their archives redirected.
- Declined: the audit log and entry history in the export. The backup holds them; the export is current content.

## As built (11 November 2026, Part 1: points 1 to 6)

Points 1 to 6 in one pull request, with 0001 point 7 amended. No migration: the limits are in Redis, the record in the
audit log. Point 7 and Part 2 are not built (see *Order*). Where the code is: `shade/features/instance-export/README.md`.
Choices the record did not settle:

1. **Where it lives.** A new part, `instance-export` (management layer, uses the plugin manager), holds the services,
   the layout and the stream. Each kind's allow-list stays with the part that owns its table, behind its front door:
   `collectionSchemaOf` and `exportEntriesPage` (entries), `exportedMedia` (media), `formsWithSubmissions`,
   `exportedSubmissions` and `formSubmissionsCsv` (forms), `exportedTeamMembers` (team), `exportedUsers` (users) and
   `exportedPlugins`, `pluginSettingsWithoutSecrets`, `pluginTables`, `pluginOwnedRows` (plugin manager). A column added
   to one of those tables is out until someone adds it there (point 3).
2. **Routes.** `GET /api/instance/export/factors`, `POST /api/instance/export/options` (a passkey challenge),
   `POST /api/instance/export/confirm` (the password and the second factor: a ticket bound to the admin and the session)
   and `POST /api/instance/export` (a form post with the ticket: the `.tar`), all session only, as 0040's. The admin's
   card is on the Settings screen under Backups; the browser saves the file as it streams, so nothing large is held in
   the browser either. Unlike 0046 the browser checks no hash: `manifest.json` holds every file's.
3. **Measured, then streamed, from one snapshot.** A tar header gives a file's size before its bytes, nothing may be
   held whole (point 2), and the API's only writable disk is a 64 MB tmpfs. So the export opens one read-only
   transaction in `repeatable read` and writes every file twice: once to count its bytes, rows and SHA-256 (keeping
   nothing), then into the tar, each file checked against the first pass (a difference ends the stream with an error).
   The audit entry and the emails, written between the two, hold the exact size. Media originals are the exception:
   their size is the library's, they are read once while streaming (one at a time and whole, since the files port only
   has `get`), and their hash is taken then, so `manifest.json` comes last in the tar. Its size is known beforehand,
   since a hash is always 64 characters. A `README.md` comes first: what each file holds and what is left out.
4. **The manifest.** `address` is the admin's address (or the API's), with the site's `siteUrl` beside it; `languages`
   holds the codes; `plugins` each with its version, whether it is trusted and whether it is on; `files` every file but
   the README and the manifest itself, in their order in the tar, with `rows` the lines of an NDJSON file and null for
   any other. `missingMedia` lists the media whose original was not in storage: they stay in `media/media.ndjson`,
   without a file, instead of failing the export. The file is named `<host of the address>-export-<day>.tar`.
5. **An entry's line.** `id`, `status`, `createdAt`, `updatedAt`, `publishedAt`; `data` is the published version in
   the default language, or the working copy when nothing is published or the collection has no drafts; `translations`
   is each other language's text as stored (only what is translated, never filled in from the default); `draft` holds
   the working copy and its translations only when it differs from the published version. `createdBy` and `updatedBy`
   are left out (team ids; the team is in `team.ndjson`). The schema file holds `slug`, `labels`, `description`,
   `singleton`, `drafts`, `titleField`, `slugField` and `fields` as declared.
6. **Media.** The library has no folders, so there is no `folder`. `alt` is an object by language code, the default
   language's text included. Variants, the storage key and the focal point are left out. A file name is the library's,
   with slashes and control characters replaced and cut to 100 bytes (a tar name's last part), its extension kept.
7. **Forms.** One pair of files per form that has submissions, named by the form's id (a deleted form's submissions
   too). The NDJSON holds `id`, `createdAt`, `answers` (label and value), `pageId`, `consent` and `read`; the keyed hash
   of the visitor's IP is left out. The CSV is the one the form's screen gives: `exportFormSubmissions` now reads in
   pages through the same generator, `formSubmissionsCsv`, so the two cannot drift apart.
8. **Team and users.** Team members: `id`, `name`, `email`, `role`, `customRole`, `active`, `createdAt` and
   `lastSeenAt` (the last sign-in). Users: `id`, `name`, `email`, `emailVerified`, `roles` (each `<plugin>:<role>` with
   its scope), `createdAt` and `lastSeenAt`, the latest activity of a session still kept (sessions go when they expire,
   so it can be null for someone who signed in long ago).
9. **Settings.** `settings.json` holds the site's settings, read through their schema, and the settings of each
   registered provider (email, payments, user accounts) without their secrets, which are stored apart. Core's own rows
   in the same table (alerts, retention, backups) are left out.
10. **Plugins.** Every installed plugin, on or off. The default folder: `settings.json` (without the settings it marks
    secret), `tables/<table>.ndjson` for its own tables (read in pages by `ctid`, stable in the snapshot) and
    `core/<table>.ndjson` for what core keeps for it (kv, private files, roles and the rest, as uninstall's backup reads
    them, one plugin at a time). The manifest part `export(ctx, write)` (types `PluginExportWrite` and
    `PluginExportBody` in the plugin SDK) runs as the plugin (`asPlugin`) in the read-only snapshot, twice (point 3),
    so it must write the same files both times; `write(path, body)` takes a relative path of plain parts (at most 120
    characters, no `..`, each path once) and a string, bytes or an iterable of either. An untrusted plugin with the
    part is refused at load, and an untrusted plugin always gets the default. Its `import(ctx, read)` half is not built:
    it waits for point 7.
11. **Audit and email.** The entry `instance.export` (target type `instance`) holds `bytes`, `parts` (counts of files,
    collections, entries, media, missing media, forms, submissions, team members and users, and the plugins' names)
    and `ipHash`. The email gives the size and the counts and says the file is not encrypted. The export is refused
    (CONFLICT) until email is set up, and the dialog says so. One export at a time is a lease, five a day a counter; an
    export that stops part way counts, as 0040's.

## History
- 11 November 2026: proposed.
- 11 November 2026: accepted by Dimitri.
- 11 November 2026: the export moved before the first release; Part 2 waits for a survey of clients' WordPress sites (*Order*).
- 11 November 2026: Part 1's export (points 1 to 6) built; 0001 point 7 amended (*As built*).
- 12 November 2026: refused until email is set up, so every admin is always told (Dimitri's review of the As built choices).
