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
| `get_page` | One page with SEO, its draft version id and the draft block tree | `pages.read` |
| `list_block_types` | Block types with fields, variants, defaults, nesting rules and a JSON schema of their props | `pages.read` |
| `get_layout` | The published navigation and footer (read only) | `pages.read` |
| `search_media` | Images by filename or alt text (id, filename, alt, size, URL) | `media.read` |
| `list_media_without_alt_text` | Images whose alt text is empty | `media.read` |
| `create_draft_page` | New unpublished page from title, slug and optional blocks | `pages.create` |
| `add_block` | Adds a block at a position in a page draft; props are validated against the block type | `pages.update` |
| `update_block_props` | Changes some props of a block in a draft (shallow merge) | `pages.update` |
| `move_block` | Moves a block (with its children) within the same draft | `pages.update` |
| `remove_block_from_draft` | Removes a block (with its children) from the draft; marked destructive for the client | `pages.update` |
| `set_alt_text` | Sets an image's alt text (1–300 characters), nothing else | `media.update` |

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
| `contact_form_list_submissions` | [Contact form](contact-form.md) | Recent submissions (name, email, message) | `admin-only`: not on the MCP server |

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
  AI user with FORBIDDEN.

## In the admin

**AI changes** (sidebar, under content; route `/ai-changes`; shown with `pages.read`). A table of page versions
whose author is an AI user, newest first, 20 per page.
- Columns: **Page** (links to the editor), **AI user**, **Note** (e.g. "AI added a Hero block", "AI changed a
  block"), **When**, **State**.
- **State**: **Published** (this version is live), **Awaiting review** (still the page's latest version, nobody
  saved after it), **Superseded** (a later version exists).
- **Awaiting review only** switch (on by default): only versions that are still the page's latest.
- Row menu: **Open in editor**; **View changes** (a side panel comparing the version with the one before it,
  block by block, the same comparison as the page history; "The AI made this page." when there is none);
  **Revert**.
- **Revert** asks "Revert the AI change to {title}?" and restores the version before the change as a new version;
  the AI change stays in the history. Disabled when the AI created the page (delete the page instead) or the user
  lacks `pages.update`.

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
- **Languages**: no tool takes a language. The AI reads and writes the default language only; translations
  ([Languages](languages.md)) and translated alt texts are out of its reach.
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

## Open points

- **Posts and pages are not reachable through the collection tools.** `posts` and `pages` set
  `ai: { read: true, write: true }` but have no `access.ai`, and `registerCollectionActions` gives the ai role no
  collection permission by default, so `list_collections` omits them and `list_entries`/`get_entry` etc. return
  FORBIDDEN. Pages are still editable through the page tools; posts are not reachable by AI at all. The tests
  hide this by overriding `access` for `pages` (`tools.test.ts`). In production only `commerce-products` works.
- **Alt text can change the live site.** `updateMedia` requests a deploy when an image used by published content
  gets new alt text, so `set_alt_text` can change the website without a person publishing. This contradicts
  "the live site never changes until a human publishes" in [../mcp.md](../mcp.md).
- **AI changes covers pages only.** Entries an AI created or updated (e.g. products) do not appear on the AI
  changes screen; they are only visible in the entry history and the audit log.
- `get_page`'s comment says to pass `draftVersionId` back through the write tools, but the write tools take no
  version id: they apply the edit to whatever draft is current at call time. A person's save between the AI's
  `get_page` and its edit is not overwritten, but the AI edits a tree it has not seen.
- The **Awaiting review only** filter means "still the latest version", so a latest AI version that has already
  been published also shows there, with the state Published.
- **View changes** compares blocks only; changes to title, slug or SEO show "No block changes".
- No language support in any tool (see Rules and limits).
- Plugin tools `commerce_list_orders` and `contact_form_list_submissions` exist but are `admin-only`, kept for a
  future admin MCP surface that does not exist yet.
- Route-level tests are `it.todo` in `tools.test.ts`: an mcp token of a non-ai user and a read-scope token at
  `/api/mcp` (both 401) are not tested.
- Future: review workflows will make the AI change review one case of a general review step
  ([../roadmap.md](../roadmap.md), section 14).
