# 0044 — Exporting an instance, and importing from WordPress

**Status: Accepted** (11 November 2026; proposed the same day). Part 1's export (points 1 to 6) is built before the first release; point 7 and Part 2 later (see *Order*). Builds on [0001](0001-what-shade-is.md) (point 7: a client can always leave),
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
| A stolen admin session exports everyone's data | Sign in again (password and second factor, five-minute ticket); no tokens; audited and emailed to all admins; five a day | to be built |
| Secrets or password hashes in the export | An allow-list of columns per kind; plugin settings marked secret stripped by core | to be built (a fixture with known secrets, searched for in the export) |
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

## History
- 11 November 2026: proposed.
- 11 November 2026: accepted by Dimitri.
- 11 November 2026: the export moved before the first release; Part 2 waits for a survey of clients' WordPress sites (*Order*).
