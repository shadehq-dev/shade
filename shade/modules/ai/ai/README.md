# AI assistants (MCP)

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [AI assistants (MCP)](https://docs.shadehq.dev/guide/ai/assistants) in the docs is made of in the code, and its tests.

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the AI module’s step `ai.changes.revert`
  (`defineModulePermissions`), gathered in `shade/exports/permissions.ts`.
- `shade/modules/ai/ai/server/mcp/`
  - `spec.ts`: `McpToolSpec` (name, description, `action` fixed or computed from input, `readOnly`, `destructive`,
    Zod input, handler) and `defineTool`.
  - `tools.ts`: the core tools, `MCP_TOOLS`, `MCP_ALLOWED_ACTIONS` (derived), `MCP_COLLECTION_VERBS`,
    `isMcpForbidden`; `editDraft` is the shared load-edit-save for page tools.
  - `collection-tools.ts`: the generic collection tools and `aiCollection` (the `ai` option check).
  - `server.ts`: `createMcpServer` (refuses forbidden actions and duplicate names at creation; `readOnlyHint` from
    `readOnly`, `destructiveHint` from `destructive`), and `runMcpTool`, one tool call with every check, which the
    server runs for each call; `http.ts`: `handleMcpHttpRequest`.
- `shade/modules/ai/ai/server/ai-changes.ts`: `listAiChanges` (versions of every collection the reader may read that
  an AI account wrote, as entries recorded when saving them (`writtenByAi`, table `entry_ai_versions`); `pendingOnly`,
  `collection`, `entryId`, `previousVersionId`) and `revertAiChange` (restores the version before, through the collection service, based on the
  change itself; only an AI-written version that is still the latest, CONFLICT otherwise; never by the AI, the step
  `ai.changes.revert` (class `never-ai`) beside the entry's update; the collection is
  required). The
  shapes (`AiChange`, `AiChangeQuery`, `RevertAiChangeQuery`) are in `shade/modules/delivery/content-delivery/shared/ai-changes.ts`,
  shared with the admin's screen.
- Admin: `shade/modules/ai/ai/admin/pages/ai-changes.vue`, locales in `shade/modules/ai/ai/admin/locales`; its entry is in
  `shade/modules/ai/ai/admin/nav.ts` (in Content), and the changes awaiting review are a source of the Inbox
  (`shade/modules/ai/ai/admin/inbox.ts`: `countAiChangesAwaiting` and `aiChangesInbox`, the newest 20, at
  `GET /api/ai-changes/count` and `GET /api/ai-changes/inbox`). A row's menu opens the entry in its editor, shows the changes
  against the version before, **publishes** the AI's version (the entry's own publish route with `versionId`: it goes live
  as the person who clicks, who needs the collection's publish action; the AI never can, decision 0002 point 3, proven by
  `shade/test/contract/ai-publish-guarantee.test.ts`) and reverts it.
- API routes: `GET`, `POST` and `DELETE /api/mcp` (`apps/api/src/routes/mcp.ts`, with the token middleware
  `withToken('mcp')` and a rate limit of 120 calls a minute per token; handler `mcp` in
  `apps/api/src/http/controllers/ai.ts`, which refuses a JSON-RPC batch of more than one message (the limit counts
  requests) and imports `@shadestack/core/mcp`, and with it the MCP SDK, on the first call); `GET /api/ai-changes` and `POST /api/ai-changes/:versionId/revert`
  (`apps/api/src/routes/api.ts`, handlers `changes` and `revert` in `apps/api/src/http/controllers/ai.ts`).
- Tokens: `resolveApiToken(ctx, raw, 'mcp')` in `shade/modules/team/team/server/team.ts` (mcp tokens resolve only for active
  ai users; the actor carries `token: { kind: 'mcp', actions: [] }` and holds what its `ai` member may; its events'
  principal is `token`).
- Modules: a manifest's `mcp.tools` entries are `{ exposure, spec }`; `validateModule` and `loadModules` in
  `shade/kernel/modules/loader.ts` require `safe-for-ai` tools to have a fixed action granted to `ai`, not
  forbidden, a `<plugin>_` name prefix, a `.read` action when read-only and none when writing; `activeMcpTools` drops tools of modules
  that are off. See [Modules](https://docs.shadehq.dev/guide/modules/managing) and [Writing a module](https://docs.shadehq.dev/developers/modules).
- No tables of its own: AI changes are versions of a collection marked in entries' `entry_ai_versions` when an `ai`
  user saved them (`writeEntry` in `shade/modules/content/entries/server/collections.ts`).

## Tests

- `shade/test/modules/ai/ai/server/mcp/tools.test.ts` (Postgres): the tool list is exactly as documented, names unique,
  no forbidden action, every action classified, read-only flags, collection verbs; server creation refuses
  forbidden or duplicate tools; reads; edits as new draft versions without publishing; readable errors with
  nothing saved; alt text only; collection tools with the `ai` option (lists, drafts, CONFLICT on a stale base
  version, FORBIDDEN without `ai`); over HTTP: initialize lists exactly `MCP_TOOLS` with no resources or prompts,
  unknown tools rejected, non-ai actors and non-MCP contexts refused.
- `shade/test/modules/ai/ai/server/ai-changes.test.ts` (Postgres): lists AI versions with the version before them,
  reverts as a new version; cannot revert a page the AI created; a role change neither hides an AI change nor makes a
  person's version one; a superseded change or a person's version is not reverted (CONFLICT, NOT_FOUND); a revert
  without the collection's update action is FORBIDDEN; pages across collections in order with their total.
- `shade/test/features/retention/server/retention.test.ts`: the versions purge removes the AI marks of the versions it
  removes.
- `apps/api/test/http/controllers/ai.test.ts`: a JSON-RPC batch of two tool calls is refused (422).
- `tools.test.ts` also: `destructive` maps to `destructiveHint`; `shade/test/kernel/modules/loader.test.ts`: a
  `safe-for-ai` write tool with a `.read` action is refused.
- `e2e/tests/ai-changes.spec.ts` (Playwright): an AI user and MCP token call `update_draft_entry`
  over `/api/mcp`; the change shows as Awaiting review, View changes shows the tree's changes, Revert restores the old
  heading; a change a person approves with Publish is live; a change a person edited after shows as Superseded with Revert disabled, and the API answers 409.
- `ai-changes.test.ts` also: changes to posts listed and reverted; a published AI change is not awaiting review.
- `tools.test.ts` also: an entry's text and an image's alt text read and written in English.
- `apps/api/test/http/middleware/auth.test.ts`: an mcp token of a user who is not an AI user, and a read token,
  are refused at `/api/mcp` (401).
- `tools.test.ts`: every tool refused to an AI context without its MCP token (over MCP or not), to another kind of the
  AI member's token, and to an admin; `shade/test/contract/service-access.test.ts` holds `runMcpTool` to its named
  rule, `mcp-token` (`service-principals.ts`), against every principal and token kind.

What reviews and releases do for people's changes is the editorial module's (`shade-plugin-editorial`); see
[Publishing and preview](../../delivery/content-delivery/README.md).

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The `ai` role has `content.read`, `media.read`, `theme.read` and `media.update`, plus the `collections.<slug>.*`
  permissions a collection grants it in its `access` setting (pages and posts grant `read`, `create` and `update`). The
  MCP server registers only tools: no MCP resources or prompts. Core's tools (media tools, `list_data_sources`) are in
  `shade/modules/ai/ai/server/mcp/tools.ts`; the `website_*` tools are the website module's (`server/mcp.ts`), its
  translation in `translatePageTexts` (`server/pages.ts`). Collection tools need the collection's `ai: { read, write }`
  option and the matching `collections.<slug>.<verb>` permission; `update_draft_entry` needs the `baseVersionId` from
  `get_entry`; `website_add_node` takes `list: slot:<name>` for an instance's slot; `commerce-products` has `ai: {
  read: true, write: true }`. Module tools come from the manifest's `mcp.tools` with exposure `safe-for-ai` (never
  `admin-only`).
- Hard limits are the AI's ceiling (`CEILINGS.ai`: classes `admin` and `never-ai`): the server refuses to start if a tool uses one, and collection tools may
  only compute `read`, `create` or `update`. The media service refuses focal point or filename changes from an AI user
  with FORBIDDEN; alt text on an image used by published content is CONFLICT ("This image is on the live site…"). The
  AI changes screen is `/ai-changes`; revert is `POST /api/ai-changes/:versionId/revert?collection=…`, allowed with
  the collection's own update action (`collections.<slug>.update`).
- The MCP endpoint `/api/mcp` (GET and POST) uses Streamable HTTP in stateless mode: a fresh server per request, no
  session kept. It needs `Authorization: Bearer shd_…` with a token of kind `mcp` of an active `ai` user, otherwise
  401; the route checks the role again (403). Each tool call is checked again in the server (`runMcpTool`): an `ai`
  user with its MCP token, or nothing (UNAUTHORIZED with no actor, FORBIDDEN for every other actor, an AI context
  without its MCP token included; an `mcp` token resolves on `/api/mcp` only, so it also means the call came over MCP), then the input
  re-parsed with the tool's schema and the action allowed over MCP and granted. ShadeErrors
  come back as `CODE: message` plus each validation issue; anything else is "Internal error" (no stack traces). The
  rate limit (120 a minute per token) is counted after the token check, per request, and a request carries one
  message (a JSON-RPC batch of several is VALIDATION); the usual JSON body size limit applies. Page
  tools read the current draft and save with it as the base version (CONFLICT instead of overwriting); impossible tree
  operations are VALIDATION; the draft save skips identical content; writes are audited with `via: mcp`;
  `website_get_page` returns `draftVersionId`, passed back as `baseVersionId`.
