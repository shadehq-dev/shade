# AI assistants (MCP)

An AI assistant (Claude Code, Claude Desktop or any other MCP client) can help write and restructure content in
SHADE. It connects over the Model Context Protocol (MCP, an open standard for giving an AI a fixed set of tools)
as an **AI user**, and can only read content and save drafts. A person reviews every AI change on the **AI changes**
screen and decides whether it goes live. Setting up a client is described in [MCP: connecting an AI assistant](../mcp.md).

## What users can do

**Admins**
- Create an AI user (role `ai`, no password, cannot sign in to the admin); see [Users and roles](users.md).
- Create an MCP token that acts as that AI user, and revoke it; see [API tokens](api-tokens.md).
  Deactivating the AI user stops all its tokens.

**The AI assistant** (through the tools listed below)
- Read pages with their draft block tree, the available block types, the published navigation and footer, and
  images in the media library.
- Create new unpublished pages; add, change, move and remove blocks in a page draft.
- Set the alt text of an image.
- Read and draft entries of collections that opt in to AI (today in practice: shop products; see Open points).

**Editors and admins**
- See every page version an AI user made, filter to those awaiting review, open the page in the editor, view the
  changes block by block, and revert a change (the previous version comes back as a new version).
- Publish what the AI drafted, in the normal page editor ([Drafts, publishing and history](versions.md)).

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| Create AI users | `users.manage` | admin |
| Create and revoke MCP tokens | `tokens.manage` | admin |
| Call MCP tools | an `mcp` token of an active `ai` user, plus the tool's permission (table below) | ai only; admins and editors are refused even with a valid action |
| See the AI changes screen and diffs | `pages.read` | admin, editor, ai (ai cannot sign in, so in practice admin, editor) |
| Revert an AI change | `pages.update`, and not an AI user | admin, editor |

The `ai` role has `pages.read`, `media.read`, `theme.read`, `pages.create`, `pages.update` and `media.update`
(`shade/platform/permissions.ts`). It gets no `collections.<slug>.*` permission unless a collection grants it in its
`access` setting.

## The MCP tools

These are all the tools; the server registers nothing else (no MCP resources or prompts). Plugin tools are added
only when the plugin is on and marks them `safe-for-ai`.

**Pages, blocks, layout and media** (`shade/features/ai/server/mcp/tools.ts`)

| Tool | What it does | Permission |
| --- | --- | --- |
| `list_pages` | Pages with title, slug, status and "has unpublished changes"; search and status filter | `pages.read` |
| `get_page` | One page with SEO, its draft version id and the draft block tree; with `locale`, the text in that language and the paths still untranslated (`untranslated`) | `pages.read` |
| `list_block_types` | Block types with fields, variants, defaults, nesting rules and a JSON schema of their props | `pages.read` |
| `list_data_sources` | Data sources for List and Cards blocks: name, settings and item fields (decision 0013) | `pages.read` |
| `get_layout` | The published navigation and footer (read only) | `pages.read` |
| `search_media` | Images by filename or alt text (id, filename, alt, size, URL) | `media.read` |
| `list_media_without_alt_text` | Images whose alt text is empty | `media.read` |
| `create_draft_page` | New unpublished page from title, slug and optional blocks | `pages.create` |
| `add_block` | Adds a block at a position in a page draft; props are validated against the block type | `pages.update` |
| `update_block_props` | Changes some props of a block in a draft (shallow merge) | `pages.update` |
| `translate_block` | Saves one block's text in another of the site's languages (text props only; other blocks and languages keep their translations) | `pages.update` |
| `move_block` | Moves a block (with its children) within the same draft | `pages.update` |
| `remove_block_from_draft` | Removes a block (with its children) from the draft; marked destructive for the client | `pages.update` |
| `set_alt_text` | Sets an image's alt text (1–300 characters), nothing else; not for images on the live site | `media.update` |

**Collections** (`shade/features/ai/server/mcp/collection-tools.ts`): only for collections with the `ai` option
(`ai: { read, write }`, see [Collections and entries](collections.md)) **and** the matching
`collections.<slug>.<verb>` permission for the ai role.

| Tool | What it does | Needs |
| --- | --- | --- |
| `list_collections` | Collections the AI may read, with their fields (nested fields included) and whether it may write | `pages.read`; lists only collections with `ai.read` and `collections.<slug>.read` |
| `list_entries` | Working copies of entries, with `where` filters and search (max 50 per page) | `ai.read` + `collections.<slug>.read` |
| `get_entry` | One entry with its fields and current version id; singletons use id `"1"` | `ai.read` + `collections.<slug>.read` |
| `create_draft_entry` | New unpublished entry (note "Created by AI") | `ai.write` + drafts on + `collections.<slug>.create` |
| `update_draft_entry` | New draft version with the given fields changed; needs the `baseVersionId` from `get_entry` | `ai.write` + drafts on + `collections.<slug>.update` |

**Plugins** (`shade/plugins/*/server/mcp.ts`)

| Tool | Plugin | What it does | Exposure |
| --- | --- | --- | --- |
| `commerce_list_orders` | [Shop](shop.md) | Recent orders with status and totals, without shipping address | `admin-only`: not on the MCP server |

Both hold personal data, so neither is reachable by AI today. Shop products are reachable through the collection
tools: `commerce-products` has `ai: { read: true, write: true }` and grants the ai role read, create and update.

## Hard limits

Whatever the ai role's permissions become, these actions can never be reached over MCP (`MCP_FORBIDDEN_ACTIONS`):
publishing and deleting pages, uploading and deleting media, theme, settings (including the deploy webhook),
users, tokens, the audit log, deploys, redirects and plugins. The server refuses to start if a tool uses one of
them, and collection tools may only compute `read`, `create` or `update` (never `publish` or `delete`).

So the AI:
- saves **drafts only**: page tools go through the pages service's draft save, collection tools never touch the
  published version, and a collection without drafts is refused for writing;
- never publishes, unpublishes, deletes or triggers a deploy by itself (but see the alt-text exception in Open points);
- cannot upload files;
- cannot change the navigation, footer, theme or settings;
- may change only the alt text of an image: the media service refuses focal point or filename changes from an
  AI user with FORBIDDEN;
- may only describe images that published content does not use yet. Alt text has no drafts, so a change on a live
  image would reach the site with the next deploy without a person publishing it; those are refused with CONFLICT
  ("This image is on the live site…") and a person sets their alt text.

## In the admin

**AI changes** (sidebar, under content; route `/ai-changes`; shown with `pages.read`). A table of versions whose
author is an AI user, of pages and of the entries of every other collection the reader may read (posts, a plugin's
products; decision 23), newest first, 20 per page.
- Columns: **Changed** (the title, linking to its editor, with its collection under it), **AI user**, **Note** (e.g.
  "AI added a Hero block", "Updated by AI"), **When**, **State**.
- **State**: **Published** (this version is live), **Awaiting review** (still the latest version, nobody saved
  after it), **Superseded** (a later version exists).
- **Awaiting review only** switch (on by default): only versions nobody reviewed yet: still the latest, and not
  published (a person publishing it counts as a review).
- Row menu: **Open in editor**; **View changes** (a side panel comparing the version with the one before it, field by
  field, title, slug, SEO and blocks; "The AI made this." when there is none); **Revert**.
- **Revert** asks "Revert the AI change to {title}?" and restores the version before the change as a new version;
  the AI change stays in the history. Disabled when the AI created it (delete it instead) or the user may not update
  it (`pages.update`, or the collection's own update action). `POST /api/ai-changes/:versionId/revert?collection=…`.

AI users and MCP tokens are made on the **Users** and **API tokens** screens ([users.md](users.md),
[api-tokens.md](api-tokens.md)). The admin is also in Dutch (`shade/features/ai/admin/locales/nl.json`).

## On the website

Nothing directly: AI changes are drafts and reach the site only when a person publishes them.

## Rules and limits

- **Endpoint**: `/api/mcp` (GET and POST), Streamable HTTP in stateless mode: a fresh server per request, no
  session kept in the CMS. Authenticated with `Authorization: Bearer shd_…`; the token must have scope `mcp` and
  belong to an active `ai` user, otherwise 401. The route checks the role again (403).
- **Every call is checked twice**: the route, then the server per tool call (the context must be `via: mcp`, the
  actor an `ai` user, the action allowed over MCP and granted). Input is re-parsed with the tool's own schema.
- **Errors the AI can read**: SHADE errors come back as `CODE: message` plus each validation issue, so the model
  can correct itself; anything else is "Internal error" (no stack traces).
- **Rate limit**: 120 calls a minute per token, counted after the token check ([Request protection](protection.md)).
  The usual JSON body size limit applies.
- **Conflict guard**: page tools read the current draft and save with it as the base version, so a person saving
  at the same moment gives CONFLICT instead of being overwritten; a person editing the page in the editor gets
  CONFLICT on their next save after an AI save. `update_draft_entry` requires the `baseVersionId` the AI read
  ([Drafts, publishing and history](versions.md)).
- **Impossible tree operations** (unknown block, wrong nesting, invalid props, block type of a plugin that is off)
  return VALIDATION and save nothing.
- **Unchanged content** saves no new version (the draft save skips identical content).
- **Audit**: every write is recorded with `via: mcp` and the AI user as actor ([Audit log](audit.md)).
  Page saves carry a note, so the version history shows what the AI did.
- **Languages** (decision 0015): `get_page` reads a draft in another language, and `translate_block` translates
  one block's text (`translatePageBlock` in `shade/features/pages/server/pages.ts`; the default language and
  unknown languages are refused). `get_entry` and `update_draft_entry` take a `locale` too (only text that can be
  translated changes; what is not sent keeps its translation or keeps falling back), and so does `set_alt_text`.
- **Editing a draft that changed.** `get_page` returns the `draftVersionId`; passed back to `add_block`,
  `update_block_props`, `move_block` or `remove_block_from_draft` as `baseVersionId`, a draft that changed since is
  refused ("The page changed since you read it: call get_page again…"). Without it the edit applies to the current
  draft.
- **Plugin tools** that are `admin-only` are never offered (only `safe-for-ai` tools reach the AI).
- **Revert** is not allowed for AI users. Reverting a *superseded* change restores the version just before it, so
  later edits by people are undone too (as a new version; they stay in the history).

## For developers

- `shade/features/ai/server/mcp/`
  - `spec.ts`: `McpToolSpec` (name, description, `action` fixed or computed from input, `readOnly`, Zod input,
    handler) and `defineTool`.
  - `tools.ts`: the core tools, `MCP_TOOLS`, `MCP_ALLOWED_ACTIONS` (derived), `MCP_COLLECTION_VERBS`,
    `MCP_FORBIDDEN_ACTIONS`; `editDraft` is the shared load-edit-save for page tools.
  - `collection-tools.ts`: the generic collection tools and `aiCollection` (the `ai` option check).
  - `server.ts`: `createMcpServer` (refuses forbidden actions and duplicate names at creation; per-call checks;
    `readOnlyHint`/`destructiveHint` annotations); `http.ts`: `handleMcpHttpRequest`.
- `shade/features/ai/server/ai-changes.ts`: `listAiChanges` (page versions joined to users with role `ai`;
  `pendingOnly`, `pageId`, `previousVersionId`) and `revertAiChange` (uses `restorePageVersion`).
- Admin: `shade/features/ai/admin/pages/ai-changes.vue`, locales in `shade/features/ai/admin/locales`; sidebar
  entry in `apps/admin/app/layouts/default.vue`.
- API routes: `ALL /api/mcp` (`apps/admin/server/app/routes/admin/mcp.ts`, token middleware `withToken('mcp')`
  in `app.ts`), `GET /api/ai-changes`, `POST /api/ai-changes/:versionId/revert`
  (`apps/admin/server/app/routes/admin/content.ts`).
- Tokens: `resolveApiToken` in `shade/features/users/server/users.ts` (mcp tokens resolve only for active ai users).
- Plugins: a manifest's `mcp.tools` entries are `{ exposure, spec }`; `validatePlugin` and `loadPlugins` in
  `shade/platform/plugins/loader.ts` require `safe-for-ai` tools to have a fixed action granted to `ai`, not
  forbidden, a `<plugin>_` name prefix and a `.read` action when read-only; `activeMcpTools` drops tools of plugins
  that are off. See [Plugins](plugins.md) and [../plugins.md](../plugins.md).
- No tables of its own: AI changes are rows of `pages_versions` by `ai` users.

## Tests

- `shade/features/ai/server/mcp/tools.test.ts` (Postgres): the tool list is exactly as documented, names unique,
  no forbidden action, every action classified, read-only flags, collection verbs; server creation refuses
  forbidden or duplicate tools; reads; block edits as new draft versions without publishing; readable errors with
  nothing saved; alt text only; collection tools with the `ai` option (lists, drafts, CONFLICT on a stale base
  version, FORBIDDEN without `ai`); over HTTP: initialize lists exactly `MCP_TOOLS` with no resources or prompts,
  unknown tools rejected, non-ai actors and non-MCP contexts refused.
- `shade/features/ai/server/ai-changes.test.ts` (Postgres): lists AI versions with the version before them,
  reverts as a new version; cannot revert a page the AI created.
- `e2e/tests/ai-changes.spec.ts` (Playwright): an AI user and MCP token call `update_block_props` over
  `/api/mcp`; the change shows as Awaiting review, View changes shows the block diff, Revert restores the old prop.
- `ai-changes.test.ts` also: changes to posts listed and reverted; a published AI change is not awaiting review.
- `tools.test.ts` also: a block edit refused on a draft that changed since `get_page`; an entry's text and an image's
  alt text read and written in English.
- `apps/admin/server/app/routes/admin/mcp.test.ts`: an mcp token of a user who is not an AI user, and a read token,
  are refused at `/api/mcp` (401).

## Open points

- Future: review workflows will make the AI change review one case of a general review step
  ([../roadmap.md](../roadmap.md), section 14).
