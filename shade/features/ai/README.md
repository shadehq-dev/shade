# AI assistants (MCP)

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [AI assistants (MCP)](https://docs.shadehq.dev/guide/ai/assistants) in the docs is made of in the code, and its tests.

## Code

- `shade/features/ai/server/mcp/`
  - `spec.ts`: `McpToolSpec` (name, description, `action` fixed or computed from input, `readOnly`, Zod input,
    handler) and `defineTool`.
  - `tools.ts`: the core tools, `MCP_TOOLS`, `MCP_ALLOWED_ACTIONS` (derived), `MCP_COLLECTION_VERBS`,
    `MCP_FORBIDDEN_ACTIONS`; `editDraft` is the shared load-edit-save for page tools.
  - `collection-tools.ts`: the generic collection tools and `aiCollection` (the `ai` option check).
  - `server.ts`: `createMcpServer` (refuses forbidden actions and duplicate names at creation; per-call checks;
    `readOnlyHint`/`destructiveHint` annotations); `http.ts`: `handleMcpHttpRequest`.
- `shade/features/ai/server/ai-changes.ts`: `listAiChanges` (versions of every collection the reader may read,
  joined to users with role `ai`; `pendingOnly`, `collection`, `entryId`, `previousVersionId`) and `revertAiChange`
  (restores the version before, through the collection service, for pages too; the collection is required). The
  shapes (`AiChange`, `AiChangeQuery`, `RevertAiChangeQuery`) are in `shade/features/publishing/shared/ai-changes.ts`,
  shared with the review queue.
- Admin: `shade/features/ai/admin/pages/ai-changes.vue`, locales in `shade/features/ai/admin/locales`; sidebar
  entry in `apps/admin/app/layouts/default.vue`.
- API routes: `GET`, `POST` and `DELETE /api/mcp` (`apps/api/src/routes/mcp.ts`, with the token middleware
  `withToken('mcp')` and a rate limit of 120 calls a minute per token; handler `mcp` in
  `apps/api/src/http/controllers/ai.ts`, which imports `@shadestack/core/mcp`, and with it the MCP SDK, on the first
  call); `GET /api/ai-changes` and `POST /api/ai-changes/:versionId/revert`
  (`apps/api/src/routes/api.ts`, handlers `changes` and `revert` in `apps/api/src/http/controllers/ai.ts`).
- Tokens: `resolveApiToken` in `shade/features/team/server/team.ts` (mcp tokens resolve only for active ai users).
- Plugins: a manifest's `mcp.tools` entries are `{ exposure, spec }`; `validatePlugin` and `loadPlugins` in
  `shade/kernel/plugins/loader.ts` require `safe-for-ai` tools to have a fixed action granted to `ai`, not
  forbidden, a `<plugin>_` name prefix and a `.read` action when read-only; `activeMcpTools` drops tools of plugins
  that are off. See [Plugins](https://docs.shadehq.dev/guide/plugins/managing) and [Writing a plugin](https://docs.shadehq.dev/developers/plugins).
- No tables of its own: AI changes are rows of `pages_versions` by `ai` users.

## Tests

- `shade/features/ai/server/mcp/tools.test.ts` (Postgres): the tool list is exactly as documented, names unique,
  no forbidden action, every action classified, read-only flags, collection verbs; server creation refuses
  forbidden or duplicate tools; reads; edits as new draft versions without publishing; readable errors with
  nothing saved; alt text only; collection tools with the `ai` option (lists, drafts, CONFLICT on a stale base
  version, FORBIDDEN without `ai`); over HTTP: initialize lists exactly `MCP_TOOLS` with no resources or prompts,
  unknown tools rejected, non-ai actors and non-MCP contexts refused.
- `shade/features/ai/server/ai-changes.test.ts` (Postgres): lists AI versions with the version before them,
  reverts as a new version; cannot revert a page the AI created.
- `e2e/tests/ai-changes.spec.ts` (Playwright): an AI user and MCP token call `update_draft_entry`
  over `/api/mcp`; the change shows as Awaiting review, View changes shows the tree's changes, Revert restores the old
  heading.
- `ai-changes.test.ts` also: changes to posts listed and reverted; a published AI change is not awaiting review.
- `tools.test.ts` also: an entry's text and an image's alt text read and written in English.
- `apps/api/src/http/middleware/auth.test.ts`: an mcp token of a user who is not an AI user, and a read token,
  are refused at `/api/mcp` (401).

The AI change review is one case of the general review step (decision 0012): see
[Publishing and preview](../publishing/README.md).
