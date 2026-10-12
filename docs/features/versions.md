# Drafts, publishing and version history

Editors work on a draft; the website only shows what someone has published. Every save keeps a snapshot of the
page or entry, called a version, so earlier states can be looked at, compared with the newest one and brought back.
Two people (or a person and an AI assistant) editing the same thing at once cannot overwrite each other without
noticing. This works the same for pages and for entries of every collection that has drafts.

## What users can do

Editors and admins:

- **Save a draft.** In the page editor this happens by itself (autosave, 2 seconds after the last change, or
  Ctrl/Cmd+S). In the entry editor it is the **Save draft** button (or Ctrl/Cmd+S). Saving never changes the
  website.
- **Publish** the latest version: from the editor (**Publish**), or for several at once from the page or entry
  list (select rows, **Publish**). Unsaved changes are saved first.
- **Unpublish**: take a page or entry off the site. Its versions are kept. From the page list (row menu or bulk),
  or the entry editor's **More actions** menu, or the entry list (bulk).
- **See the history**: newest first, with who saved each version, when, its note, a **Published** badge on the
  live version and **· latest** on the newest.
- **Open a version** to see its blocks as an outline (type, and its headline, title, heading or label), and,
  for an older version, **Changes since this version**: what is different in the newest version.
- **Restore** an older version: it is copied into a new newest version. Nothing is published and no history is
  lost.
- **Resolve a conflict** when someone else saved in between (see below).

Automatically:

- Every save that changes something adds a version. Saving without changes adds none, so autosave does not flood
  the history.
- Changing a page's title, slug or SEO in its settings also saves a version. When the page was live without other
  pending changes, that version is published straight away, so the site follows.

AI assistants save drafts only and never publish. Their changes appear in the same history and on the AI changes
screen, where a person can review and revert them; see [AI assistants](ai.md).

Collections defined with `drafts: false` have none of this: a save is live at once, there are no versions, no
history and no publish or unpublish (see [Collections and entries](collections.md)).

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| Save a page draft, restore a page version | `pages.update` | admin, editor, ai |
| Create a page (first version) | `pages.create` | admin, editor, ai |
| Publish or unpublish a page | `pages.publish` | admin, editor |
| Page history, open and compare versions | `pages.read` | admin, editor, ai |
| Revert an AI change | `pages.update`, and not an AI user | admin, editor |
| Save, restore an entry version | `collections.<slug>.update` | admin; editor by default |
| Publish or unpublish an entry | `collections.<slug>.publish` | admin; editor by default |
| Entry history, open and compare versions | `collections.<slug>.read` | admin; editor by default |

- "Editor by default": a collection's `access` option can narrow what editors may do; without it editors get every
  verb (`shade/platform/permissions.ts`, `registerCollectionActions`).
- ai: no `collections.<slug>.*` permissions. Collections with the `ai` option are reachable through MCP, drafts
  only ([AI assistants](ai.md)).
- Saving a page's text in another language goes through the collection route, so it checks
  `collections.pages.update` (editors have it; the ai role does not).
- In the admin, **Publish** and **Unpublish** are hidden or disabled without the publish permission, and
  **Restore** is hidden without the update permission.

## In the admin

### Page editor (`/pages/<id>`)

The top bar (`VisualToolbar.vue`) shows the save state, with these labels: **No changes**, **Unsaved changes**,
**Saving…**, **Saved**, **Changed elsewhere** and **Save failed**. Next to it are an **Unpublished changes** badge
(when the latest version is not the live one), the **History** button, **Preview** and **Publish**.

- **Autosave** (`useEditor.ts`): every change schedules a save 2 seconds later. Changes made while a save is
  running are saved next. Leaving the editor or closing the tab saves pending changes first. A failed save with
  field problems keeps the page unsaved and marks the problems.
- **Publish** saves pending changes, publishes the latest version and shows "Published / The site will rebuild."
  If the version cannot be published, the problems are shown and the editor selects the block of the first
  problem.
- **Conflict dialog** "Someone else saved this page": opens when a save is refused because the page changed
  elsewhere. Autosave stops until it is resolved. Choices: **Copy my content** (the block tree as JSON on the
  clipboard), **Reload their version** (your changes are lost) or **Overwrite with mine** (saves your content on
  top of theirs as a new version). Clicking **Changed elsewhere** reopens it.
- In another language the same autosave and conflict guard apply; the history then loads versions in that
  language.

### Entry editor (`/collections/<slug>/<id>`)

- Header: a status badge (**Unsaved**, **Unpublished changes**, or draft/published), **Save draft** (just **Save**
  for collections without drafts), **Publish**, and **More actions** with **History** (once the entry has a
  version) and **Unpublish** (when it is published).
- No autosave. A guard asks before leaving with unsaved changes.
- **Conflict**: the dialog "Someone else saved this entry" offers **Reload their version** (unsaved changes are
  lost) or cancel to keep editing and copy changes over by hand. There is no overwrite.

### Lists

- `/pages` and `/collections/<slug>`: status badges (published / draft, plus **Changes** when a published item has
  unpublished changes), status filter, and row and bulk **Publish** / **Unpublish**. Bulk unpublish only acts on
  the selected items that are published.

### Version history panel

A slide-over titled **Version history** (`EditorVersionHistory.vue`), shared by pages and entries:

- 20 versions at a time, **Load older versions** for more. Each row: time ago (full date on hover), author
  (**Unknown** when the user is gone or it was the system) and note.
- Clicking a row opens it. The newest version shows only its blocks. An older one also shows **Changes since
  this version**, comparing it with the newest version:
  - entries: field by field, in field order, with labels such as "SEO › SEO title". A blocks field lists its block
    changes; any other field (text, repeater, relation, link…) is shown as **Changed** as a whole;
  - pages: block by block. Each block is **Added**, **Removed**, **Moved** or **Changed**, and a changed block
    names the changed fields (and "style" when its variant changed), via `BlockChangeList.vue`;
  - "Same as the latest version." when nothing differs.
- Versions are loaded in the language being edited, so translated text is compared too.
- **Restore** (all rows except the newest) asks "Restore this version?" and then copies it into a new version.
  The editor reloads to show it. When someone saved in between, the panel says "Someone else saved in the
  meantime".

## On the website

- The site only ever reads published versions: for pages the slug, title, SEO and content all come from the
  published version, never from the draft (`getPublishedPage`, `listPublishedSlugs`, and `readPublished` in the
  collection service for entries).
- Publishing and unpublishing request a site rebuild when the collection has `publicApi` (pages do). The change is
  visible once the rebuild is done. Unpublishing an item that was not published does nothing.
- Collections without drafts are live at once: creating, saving or deleting requests a rebuild.
- Drafts can be seen through **Preview**: a signed link of 10 minutes to the server-rendered `/preview` route.
- A page that goes live under a new slug leaves a redirect from its old path; see [Redirects](redirects.md).

## Rules and limits

**Storage.** The main row is the working copy. Each save also writes an immutable snapshot to `<slug>_versions`
and points `latest_version_id` at it. Publishing points `published_version_id` at a snapshot and sets `status` to
`published` and `published_at`. "Unpublished changes" means the latest version is not the published one.

**Drafts versus published content.**
- A draft may be incomplete: saves validate in draft mode (required fields may be empty).
- Publishing re-validates the snapshot in publish mode: required fields, block trees, every reference still
  existing, and alt text on images. Otherwise VALIDATION "This version cannot be published yet" with the problems.
- Publishing with no version yet is refused ("Nothing to publish yet: save first").
- The API can publish any version of the item (`versionId`); the admin always publishes the latest.

**Conflict guard.**
- Every save and restore sends `baseVersionId`, the version the editor started from (`null` only before the first
  version). The service locks the row and compares it with `latest_version_id`. If they differ: 409 CONFLICT
  "This page was changed by someone else. Reload to see their changes." (the item's name instead of "page").
- AI tools use the same guard: the MCP collection tools take `baseVersionId` from the AI, and the page tools use
  the draft they loaded just before saving. A person with the editor open then gets the conflict on their next
  save.

**Unchanged saves.** If the data equals the current working copy, no version is added and the latest is returned.
In another language, only that language's text is compared.

**Versions are snapshots of all languages.** A snapshot holds the default-language data and every translation.
Saving one language keeps the others in the new snapshot; restoring brings back every language as it was then.

**Restore.**
- Copies an old snapshot into the working copy and a new version; history is never rewritten.
- Validated in draft mode against today's fields and blocks; references that no longer exist give VALIDATION.
- Never publishes.
- Always adds a version, even when the old version equals the newest.

**Notes.** Optional, at most 200 characters (`note` on save and create). Notes the system writes:

| Note | When |
| --- | --- |
| `Created` | first version, unless the caller gave a note |
| `Translated (<code>)` | a save of another language without a note |
| `Updated page settings` | title, slug, SEO or template changed in page settings |
| `Updated page settings (slug was "<old>")` | the same, with a new slug on a published page |
| `Restored from <YYYY-MM-DD HH:MM> (<author>)` | restore; time in UTC, author when known |
| `Created by AI` / `Updated by AI` | MCP collection tools; MCP page tools pass the AI's own note |

Normal saves from the editors carry no note.

**Deleting** an item deletes all its versions (cascade). Version snapshots never block deleting media or other
items they mention: their references are set to null instead.

**Retention.** Versions are kept until the item is deleted; there is no limit or clean-up.
- **Comparing.** The history panel (`EditorVersionHistory`, in the entries feature, texts `entries.history.*`)
  compares field by field for pages too: page versions carry their whole data, so a change of title, slug or SEO
  shows. A block counts as *moved* only when its parent changes or its order among the siblings it kept changes:
  adding or removing a block moves no other.
- **Restoring** runs after a check: the page editor first saves what autosave has not sent yet; the entry editor
  asks before replacing unsaved changes. Restoring the version that is already the newest adds nothing.
- **Conflicts.** The entry editor offers what the page editor does when someone else saved meanwhile: *Reload their
  version*, *Overwrite with mine* (saved on top of theirs, which stays in the history) and *Copy my content*.
- **Publish notes** (`note` on publish, pages and entries alike) are kept with the publish entry in the audit log
  (decision 18): "Published page "Prijzen": Prijzen voor 2027", and `meta.note`.
- **Publishing an older version** is restore, then publish; the API also takes a `versionId` to publish.
- **Old versions** are thinned out by retention (kind `versions`, decision 19): versions older than two years by
  default (at least 30 days, adjustable), never an entry's latest or published version.
- **AI users** hold `pages.update`, which is what restoring checks, but cannot reach the restore route: they cannot
  sign in to the admin, and their MCP tokens only work on `/api/mcp`, where no tool restores.

## For developers

- **Collection service** `shade/features/entries/server/collections.ts`: `saveEntry` (→ `save`, `saveLanguage`,
  `saveData`), `publishEntry`, `unpublishEntry`, `listEntryVersions`, `getEntryVersion` (with `locale`),
  `restoreEntryVersion`. Snapshots: `writeEntry` / `insertSnapshot`. `uncheckedEntries` gives the same functions
  without the `collections.*` check, for facades.
- **Pages facade** `shade/features/pages/server/pages.ts`: `saveDraft`, `publishPage`, `unpublishPage`,
  `listPageVersions`, `getPageVersion`, `restorePageVersion`, `updatePageMeta`. It checks `pages.*` and calls
  `uncheckedEntries`.
- **Schemas**: `SaveDraftInput`, `PublishInput`, `RestoreVersionInput` (`shade/features/pages/shared/pages.ts`);
  `SaveEntryInput`, `PublishEntryInput`, `EntryVersion`, `EntryVersionSummary`
  (`shade/features/entries/shared/entries.ts`).
- **Comparison**: `diffBlocks` (`shade/blocks/tree/diff.ts`, by block id: added, removed, moved, changed props or
  variant) and `diffEntryData` (`shade/features/entries/shared/diff.ts`, field by field, groups descended).
  Both run in the browser.
- **Admin**: `shade/features/pages/admin/composables/useEditor.ts` (autosave, `AUTOSAVE_DELAY_MS`, conflict state),
  `components/VisualToolbar.vue` (save state, conflict dialog), `components/EditorVersionHistory.vue`,
  `components/BlockChangeList.vue` (also used by the AI change review),
  `shade/features/entries/admin/pages/collections/[slug]/[id].vue`. Texts: `pages.history.*`, `pages.changes.*`,
  `pages.editor.autosave.*`, `pages.editor.conflict.*`, `entries.edit.*`.
- **API routes** (`apps/admin/server/app/routes/admin/pages.ts`, `collections.ts`):

| Method and path | Service |
| --- | --- |
| `PUT /api/pages/:id/draft` | `saveDraft` |
| `POST /api/pages/:id/publish`, `/unpublish` | `publishPage`, `unpublishPage` |
| `GET /api/pages/:id/versions`, `/versions/:versionId?locale=` | `listPageVersions`, `getPageVersion` |
| `POST /api/pages/:id/versions/:versionId/restore` | `restorePageVersion` |
| `PUT /api/collections/:slug/:id` | `saveEntry` (with `locale`: one language) |
| `POST /api/collections/:slug/:id/publish`, `/unpublish` | `publishEntry`, `unpublishEntry` |
| `GET /api/collections/:slug/:id/versions`, `/versions/:versionId?locale=` | `listEntryVersions`, `getEntryVersion` |
| `POST /api/collections/:slug/:id/versions/:versionId/restore` | `restoreEntryVersion` |

- **Tables**: per collection with drafts, `<slug>` (`latest_version_id`, `published_version_id`, `status`,
  `published_at`) and `<slug>_versions` (`parent_id`, `version_note`, `version_author_id`, `version_created_at`),
  with mirrored child, join and translation tables. Pages: `pages`, `pages_versions`. See
  [../collections.md](../collections.md).
- **Audit entries** (in the same transaction): `collections.<slug>.create` / `.update` with the `versionId`
  (plus `locale` for a language save, `restoredFrom` for a restore), `collections.<slug>.publish` with the
  `versionId` for publish, and the same action with summary "Unpublished …" for unpublish. Pages are audited as
  `collections.pages.*`.
- **Hooks** after commit: `onEntrySave`, `onEntryPublish`, `onEntryUnpublish`; pages also `onPageSave`, `onPublish`,
  `onUnpublish`. Only when something changed.
- **Deploys**: `ctx.deploy.request(...)` on publish, unpublish, and on every change of a live collection without
  drafts, when the collection has `publicApi`.

## Tests

- `shade/features/entries/server/collections.test.ts` (Postgres): incomplete drafts but complete publishes; the
  conflict guard and no snapshot for unchanged saves; drafts kept off the public API until published; restore as a
  new version with a "Restored from" note; unpublish idempotent with one deploy.
- `shade/features/pages/server/pages.test.ts` (Postgres): save, unchanged save, CONFLICT, publish and the
  `isPublished` flag; the site only sees published content; meta changes of clean live pages go live; restore;
  AI users save drafts but cannot publish.
- `shade/features/entries/server/translations.test.ts` (Postgres): snapshots hold every language, and restoring
  brings them all back.
- `shade/features/ai/server/ai-changes.test.ts` (Postgres): AI versions listed and reverted as a new version.
- `shade/blocks/tree/diff.test.ts`, `shade/features/entries/shared/diff.test.ts` (unit): the block and field
  comparisons.
- `e2e/tests/history.spec.ts` (Playwright): "Changes since this version" for an entry (field by field, "SEO › SEO
  title") and a page (block by block; the newest version has no comparison).
- `e2e/tests/editor.spec.ts` (Playwright): autosave reaches **Saved** and the draft is stored; publish refused
  with the problem block shown, then published.
- `e2e/tests/pages.spec.ts` (Playwright): creating a page and a taken slug; nothing about versions.
- Not covered by an e2e test: the conflict dialogs, Restore in the panel, unpublish.
- `shade/blocks/tree/diff.test.ts`: adding or removing a block moves no other; into another parent is a move.
- `collections.test.ts` also: restoring the newest version adds nothing.
- `pages.test.ts` also: the publish note in the audit log.
- `retention.test.ts`: old versions go, the latest and the published one stay.
- `e2e/tests/entries.spec.ts`: "offers to overwrite when someone else saved the entry meanwhile".

## Open points

- **Unpublish has no audit action of its own**: it is recorded as `collections.<slug>.publish` with an
  "Unpublished" summary (to be settled with the other audit action names).
- Planned: scheduled publish and unpublish, review workflows and releases ([roadmap §14](../roadmap.md)).
