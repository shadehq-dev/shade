# Pages and the visual editor

Pages are the pages of the website: the home page, "About us", "Contact" and so on. Each page is a tree of
**blocks** (a hero, a text, columns, a list of posts…) that editors put together in the **visual editor**: an outline
of the blocks on the left, a live preview of the real site in the middle and the settings of the selected block on
the right. Every change is saved as a draft automatically; the site only changes when someone publishes. Pages are
the built-in `pages` collection, with their own screens instead of the generic entry editor.

## What users can do

On the Pages list (editors and admins):

- See every page with its title, address (`/slug`), status (`published` or `draft`), a **Changes** badge when a
  published page has unpublished edits, and when it was last updated. 20 pages per page of results.
- Search by title or slug, filter on **All / Published / Draft**, sort by title or **Updated**.
- Create a page with **New page**: a title and a slug. The slug follows the title until you type in it; leave it
  empty for the home page. The editor opens on the new page.
- Per row: **Edit**, **View on site** (published pages with an address of their own: not the not-found page or an
  item template), **Unpublish** (asks first), **Delete** (asks first; deletes the whole
  history).
- Select rows and **Publish**, **Unpublish** or **Delete** them together. Each page is handled on its own; the
  toast reports how many succeeded ("Published 2 of 3 pages").

In the visual editor:

- Add blocks with **Add block** (top level) or **Add** inside a container. The picker shows only blocks that may go
  there, grouped by category, with search; Enter takes the first match.
- Reorder and nest blocks by dragging the handle in the outline, with Alt+↑/↓, or with the row menu (**Duplicate**,
  **Move up**, **Move down**, **Remove**). Containers collapse and expand.
- Select a block by clicking it in the outline or in the preview, then edit its fields and its **Style** (variant)
  in the inspector. Duplicate or remove it there too; removing a block that holds other blocks asks first.
- Undo and redo (up to 100 steps; typing in one block's field within a second counts as one step).
- Watch the preview follow every change before it is saved, on desktop, tablet (768 px) or mobile (390 px) width.
- Open the saved draft in a new tab (**Preview**), **Publish**, open the **History** (see [versions.md](versions.md)).
- Switch language when the site has more than one: translate the block text and the page's title, slug and SEO
  (see [languages.md](languages.md)).
- Edit the page settings on the inspector's **Page** tab: title, slug, SEO and item template.

Special pages:

- **Home page**: the page with the empty slug, shown at `/` (and `/<language>` in other languages).
- **Not-found page**: a published page with the slug `404` is the content of the site's not-found page.
- **Item templates**: a page can be the template for every item of a collection with item pages, e.g. every post
  (decision [0013](../decisions/0013-data-sources-and-data-blocks.md)).

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| See the Pages list, open the editor, history, preview links, block types | `pages.read` | admin, editor, ai |
| Create a page | `pages.create` | admin, editor, ai |
| Save drafts, change page settings, restore a version | `pages.update` | admin, editor, ai |
| Publish and unpublish | `pages.publish` | admin, editor |
| Delete a page | `pages.delete` | admin, editor |
| **View on site** in the list (needs the site URL, `GET /api/settings/public`) | `pages.read` | admin, editor |

The `ai` role works through MCP (see [../mcp.md](../mcp.md)) and only ever writes drafts. Changing the settings of a
live page without other pending changes also publishes them, so that path additionally needs `pages.publish`
(see "Rules and limits"). The **Publish** button and the bulk/row publish actions are hidden or disabled without
`pages.publish`; **Delete** without `pages.delete`.

## In the admin

**Pages** (sidebar, `/pages`; keyboard `g` then `p`). A table with a checkbox column, Title (with the slug below
it), Status, Updated and a row menu. The toolbar has the search box ("Search title or slug…") and the status
filter; with rows selected a "{count} selected" menu appears with the bulk actions. Empty states: "No pages yet" or
"No pages match". Deleting a page that other pages, the navigation or the footer still link to fails with a
message naming them; in bulk such pages are skipped.

**New page** modal: Title (required) and Slug (with a `/` prefix, "Leave empty for the home page."). A taken slug
shows the error on the slug field.

**Page editor** (`/pages/<id>`), three resizable panels:

- **Outline** (left): the block tree. Each row shows the block's icon, name and a short summary (its headline, title
  or label). Drag by the grip handle; a drop the nesting rules refuse snaps back with "That is not possible here".
  Columns get their columns from their style, so a Columns block has no **Add** button of its own.
- **Preview** (middle): the site's `/preview` page in an iframe, with Desktop / Tablet / Mobile buttons. Hovering a
  block outlines it (dashed) in both the preview and the outline; the selected block gets a solid outline with its
  type as a label. Clicks in the preview select blocks instead of following links. Selecting in the outline scrolls
  the preview to the block.
- **Inspector** (right), two tabs:
  - **Block**: the selected block's name with Duplicate and Remove, **Style** (when the block has more than one
    variant), the data settings of a data block (List, Cards; see [data-sources.md](data-sources.md)) and the block's
    fields. After a failed save or publish the problems show next to the fields. Without a selection: "No block
    selected — Click a block in the preview or the outline."
  - **Page**: the page settings: Title, Slug ("Empty for the home page."), **SEO** (SEO title — "Defaults to the page
    title.", Meta description, Social image, Hide from search engines) and **Item template** ("Template for": a
    collection with item pages or "None: a normal page"; then "Address of the items", e.g. `/nieuws/…`). **Save
    settings** saves pending content first. Changing the slug of a published page asks "Change the address of a live
    page?". The toast says whether the change goes live now ("The site will rebuild.") or with the next publish.
- **Toolbar** (top): back to Pages, the page title, a language switch (only with more than one language; hidden
  languages are marked), Undo, Redo, the autosave state, an "Unpublished changes" badge (wide screens), History,
  Preview (opens the draft in a new tab) and Publish.

**Autosave**: 2 seconds after the last change the draft is saved. The state reads "No changes", "Unsaved changes",
"Saving…", "Saved", "Changed elsewhere" or "Save failed". Pending changes are also saved when leaving the editor,
before publishing, before opening the preview, before switching language and before saving the page settings; closing
the tab with unsaved changes triggers a save and the browser's "leave page?" prompt.

**Publish** saves first; when the save or publish is refused ("Could not publish"), the editor selects the block the
first problem is in. On success: "Published — The site will rebuild."

**Conflict dialog** ("Someone else saved this page"): shown when another user or an AI client saved the page since it
was loaded. Autosave stops. Options: **Reload their version** (your changes are lost), **Overwrite with mine** (saves
your tree on top of theirs) or **Copy my content** (puts your block tree on the clipboard as JSON). Clicking the
"Changed elsewhere" status reopens the dialog.

**Keyboard shortcuts** in the editor (Ctrl on Windows/Linux, ⌘ on macOS):

| Keys | Does |
| --- | --- |
| Ctrl/⌘+Z, Ctrl/⌘+Shift+Z | Undo, redo |
| Ctrl/⌘+S | Save now (also while typing in a field) |
| Ctrl/⌘+D | Duplicate the selected block |
| Delete, Backspace | Remove the selected block (no confirmation; undo brings it back) |
| Alt+↑, Alt+↓ | Move the selected block up or down within its parent |
| Escape | Clear the selection |

**In another language** the structure is fixed: no adding, moving, removing, duplicating or changing styles ("Same in
every language"). Only text changes. The Page tab then shows "Page title and SEO in {language}" (title, slug with a
`/<language>/` prefix, SEO title, meta description), and text not yet translated is marked.

### Core blocks

Built-in block types, in picker order (`shade/blocks/definitions`). Plugins add their own; blocks of a plugin that is
switched off are hidden from the picker but stay on pages. How they look on the site: [The website](website.md).

| Block | Category | What it is | Styles |
| --- | --- | --- | --- |
| Hero (`hero`) | Heroes | Page opener: eyebrow, headline (required), subheadline, image, up to two buttons | Centered, Split, Background image |
| Text (`rich-text`) | Content | Formatted text (headings, paragraphs, lists, links), narrow/normal/wide | Plain, Boxed |
| Call to action (`cta`) | Marketing | Headline, text and one (required) or two buttons | Banner, Card, Inline |
| Features (`features`) | Marketing | Headline, intro and a list of features with Lucide icon, title, text and link; 2–4 columns | Grid, List, Cards |
| FAQ (`faq`) | Content | Questions and answers, optionally with FAQPage structured data | Accordion, List, Two columns |
| Form (`form`) | Forms | A form built under Forms, with headline and intro (the consent checkbox is a setting of the form) | Stacked, Card |
| Search (`search`) | Content | A search box over the site's pages | Default |
| Section (`section`) | Layout | Groups blocks with a background (none, surface, primary, image), padding, width and anchor. Top level only, up to 50 blocks | Default |
| Columns (`columns`) | Layout | 2–4 columns side by side, stacked on small screens; gap, alignment, stack breakpoint, reverse order | 2, 3, 4 columns |
| Column (`column`) | Layout | One column of a Columns block; only exists inside one, up to 20 blocks | Default |
| Grid (`grid`) | Layout | Blocks in an evenly sized, wrapping grid (2/3/4/6 columns), up to 24 blocks | Plain, Cards |
| List (`list`) | Layout | Repeats the blocks inside it for every item of a data source ([data-sources.md](data-sources.md)), up to 20 blocks | Grid, Cards |
| Cards (`cards`) | Content | Items of a data source as cards, showing the fields chosen | Cards, Plain |
| Download (`download`) | Media | A PDF from the media library with title, description and link label | Card, Link |
| Account (`account`) | Content | Greets signed-in visitors and links to their account (in the page's language), or invites others to sign in; rendered per visitor. Offered, and rendered, only while visitor accounts are on (decision 22) | Bar, Card |
| Spacer (`spacer`) | Layout | Vertical space (XS–XL), optionally with a divider line | Space, Divider |

The header and footer are not blocks on a page; they are edited separately ([layout.md](layout.md)).

## On the website

- Every published page is a static page at `/<slug>` in the default language and `/<language>/<slug>` in the
  others; the home page at `/`. Slug, title, SEO and content always come from the **published** version, never from a
  draft. See [The website](website.md).
- The `404` page is not served at `/404`; its blocks are the not-found page for every unknown path (status 404,
  always `noindex`, left out of the sitemap). Without such a page the site shows a short "Page not found" message in
  its default language.
- Item template pages are not on the site themselves; each published item gets `/<address>/<item slug>` built from
  the template.
- `/preview?token=…` renders a draft (server-rendered, `noindex`, only frameable by the CMS). The token is signed by
  the CMS and valid for 10 minutes.
- Personal blocks (Account) are rendered per visitor as server islands around the static page (decision
  [0014](../decisions/0014-personal-pages-astro.md)).

## Rules and limits

- **Title**: required, at most 200 characters. **Slug**: lowercase letters, digits, dashes and slashes, at most 200
  characters, unique (CONFLICT when taken). Empty means the home page, so there is one home page.
- **Reserved slugs**: a slug whose first segment is `account`, `preview`, `pagefind`, `_astro` or `_server-islands` is
  refused ("… is used by the site itself").
- **SEO**: SEO title ≤ 120, meta description ≤ 320, social image (1200×630), "Hide from search engines", and a
  canonical URL (in the data model, not in the settings form).
- **Blocks** are validated on every save, not only on publish: known types and variants, each block's own fields
  (e.g. a Hero needs a headline), unique ids, nesting rules, at most 3 levels deep and 500 blocks per page. A draft
  that breaks these is not saved ("Save failed", problems shown at the fields).
- **Publishing** checks the version again, plus that every referenced item, image and page still exists and the
  alt-text rule for images.
- **Nesting rules** (`shade/blocks/nesting.ts`) are shared by the picker, drag and drop and the server, so the
  editor never offers what the server would refuse: Section only at the top level; Column only inside Columns;
  Columns, Grid, List and Section never inside another of the same type; Columns holds exactly as many columns as
  its style says. Switching Columns to fewer columns removes the extra ones, asking first when they hold blocks.
- **Concurrency**: every save sends the version it started from; if someone else saved in between, the save is
  refused (CONFLICT) and the conflict dialog opens. Unchanged content is not saved again, so autosave does not
  flood the history.
- **Page settings** are saved as a version of their own. On a page that is live without other pending changes they
  are published at once (with a rebuild); otherwise they go live with the next publish. A published page whose slug
  changes gets a 301 redirect from its old path once the new slug is live ([redirects.md](redirects.md)).
- **Item templates**: only for a collection with item pages (VALIDATION otherwise), one template per collection
  (CONFLICT names the page that already is). The address of the items is required.
- **Unpublish** is idempotent and keeps all versions. **Delete** removes the page and all its versions; it is
  refused while other pages, the navigation or the footer link to it.
- **Languages**: structure is shared by all languages and changes only in the default language
  (decision [0015](../decisions/0015-multi-language.md)).
- **SEO changes are partial.** `PATCH /api/pages/:id` changes only the SEO fields sent (`PageSeoPatch`; `null`
  clears one). Until October 2026 a change of only the SEO title also cleared the social image and `noindex`,
  because the schema's defaults made them look sent (API and AI calls; the editor always sent the whole form).
- **Canonical URL** in the page settings ("Only when this content has its main address elsewhere"); empty clears it.
- **Removing a block with children** asks first, however it is removed: the inspector, the outline menu, or
  Delete/Backspace (`editor.remove`). Undo brings it back.
- **Scroll sync.** The preview reports the block at its top (`scroll-sync`); the outline marks that row and keeps it
  in view. Dragging blocks inside the preview (`reorder`) is not offered: blocks move in the outline.
- **The pages list** filters on *Changed since publishing* (published pages with newer edits).
- **The 404 page** is built in every visible language (`/en/404/`; Caddy answers a missing `/en/…` address with it), from its translation.

## For developers

- **Shared**: `shade/features/pages/shared/pages.ts` — `Page`, `PageSummary`, `PageWithDraft`, `PageVersion`, `PageSeo`,
  `PageTemplate`, inputs (`CreatePageInput`, `UpdatePageMetaInput`, `SaveDraftInput`, `PublishInput`,
  `RestoreVersionInput`, `PageListQuery`).
- **Collection**: `shade/features/entries/shared/builtin/pages.ts` (fields `title`, `slug`, `seo`, `content`,
  `templateFor`, `itemPath`; `admin.hidden` because Pages have their own screens). Tables `pages` and
  `pages_versions` are generated (`shade/features/entries/server/collections.generated.sql.ts`).
- **Service**: `shade/features/pages/server/pages.ts` — `listPages`, `getPage`, `createPage`, `updatePageMeta`,
  `saveDraft`, `publishPage`, `unpublishPage`, `deletePage`, `listPageVersions`, `getPageVersion`,
  `restorePageVersion`, `listPublishedSlugs`, `getPublishedPage`. Typed facades over the collection service
  (`uncheckedEntries`), checking `pages.*` permissions themselves. Hooks: `onEntrySave`/`onPageSave`,
  `onEntryPublish`/`onPublish`, `onEntryUnpublish`/`onUnpublish`, `onEntryDelete`/`onPageDelete`.
- **API** (`apps/admin/server/app/routes/admin/pages.ts`): `GET /api/pages`, `POST /api/pages`, `GET /api/pages/:id`,
  `PATCH /api/pages/:id`, `DELETE /api/pages/:id`, `PUT /api/pages/:id/draft` (409 on a stale `baseVersionId`),
  `POST /api/pages/:id/publish`, `POST /api/pages/:id/unpublish`, `POST /api/pages/:id/preview` (`{ token, url,
  expiresAt }`), `GET /api/pages/:id/versions`, `GET /api/pages/:id/versions/:versionId`,
  `POST /api/pages/:id/versions/:versionId/restore`. Block types: `GET /api/blocks` (`shade/blocks/service.ts`).
  Translations are saved through `PUT /api/collections/pages/:id` with a `locale`.
- **Admin**: `shade/features/pages/admin/pages/pages/index.vue` (list), `pages/pages/[id].vue` (editor);
  components `VisualOutline`, `VisualOutlineItem`, `VisualBlockPicker`, `VisualInspector`, `VisualPreview`,
  `VisualToolbar`, `EditorPageSettings`, `EditorCreatePageModal`, `EditorVersionHistory`, `BlockChangeList`;
  composables `useEditor.ts` (state, autosave, shortcuts, languages), `useEditorPreview.ts` (bridge),
  `useBlockDefinitions.ts`; pure helpers `utils/history.ts` (undo/redo) and `utils/outline.ts` (drop → move).
- **Blocks**: `shade/blocks/definitions/*` (one file per block), `define.ts` (`BlockDefinition`, `NestingRules`),
  `registry.ts`, `nesting.ts`, `validate.ts` (`validateBlockTree`), `tree/` (insert, move, remove, duplicate,
  update, diff), Astro components in `shade/blocks/astro/`.
- **Preview bridge** (decision [0008](../decisions/0008-layout-in-visual-builder.md)): protocol in
  `shade/features/publishing/shared/bridge.ts` (`AdminToPreviewMessage`: select, hover, update, scroll-to, theme;
  `PreviewToAdminMessage`: ready, select, hover, reorder, scroll-sync), site side in
  `apps/site/src/scripts/preview-bridge.ts`. Both sides check origin and source and send with an explicit target
  origin. On `update` the site POSTs the unsaved tree to `/preview/fragment` (`apps/site/src/pages/preview/fragment.astro`),
  which renders the blocks on the server and swaps them into `<main>`, keeping the scroll position.
- **Site**: `apps/site/src/pages/[...slug].astro`, `404.astro`, `preview.astro`, `sitemap.xml.ts`.

## Tests

- `shade/features/pages/server/pages.test.ts` (Postgres): reserved slugs; create, save, publish and list; only
  published content reaches the site and meta changes of clean live pages follow; restore and refusing to delete
  linked pages; AI users edit drafts but never publish.
- `shade/blocks/validate.test.ts`: tree validation (defaults, unknown types/variants, prop paths and messages,
  nesting, child counts per variant, depth and size), `canContain`, bindings in data blocks.
- `shade/blocks/tree/*.test.ts`: find, insert, move, remove, duplicate, update (immutability, nesting, min/max
  children), `createBlockNode` and default props of every built-in block, `diffBlocks`.
- `shade/features/pages/admin/utils/history.test.ts`: undo/redo, coalescing, the 100-step limit.
- `e2e/tests/pages.spec.ts`: create a page and find it in the list; a taken slug is refused.
- `e2e/tests/editor.spec.ts`: insert, edit, autosave, undo/redo, reorder (also by dragging a block's handle in the
  outline), picker filtering and columns per style;
  publish and pointing at the block with a problem; Cards; item templates; List with bindings.
- `e2e/tests/languages.spec.ts` (translating a page in the editor), `e2e/tests/history.spec.ts` (page comparison).
- `e2e/site-tests/site.spec.ts`: the editable not-found page; the editor's live preview of unsaved changes and
  selecting by clicking in the preview.
- `shade/features/pages/server/pages.test.ts` also: only the SEO fields sent change; the full navigation shape
  (dropdown items, the button) still matches `NavigationContent`.
- `e2e/tests/editor.spec.ts` also: Delete on a container asks and Cancel keeps it, the row menu asks too; a
  conflict when another tab saved first, resolved with *Overwrite with mine*; the canonical URL and the *Changed
  since publishing* filter.

**Planned** ([roadmap](../roadmap.md), step 14): scheduled publishing, review workflows and releases.

## Open points

None known.
