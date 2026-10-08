# Phase 06 — MCP server: todo

Implemented already: `McpToolSpec`/`defineTool`, all twelve tool definitions (input schemas, actions,
descriptions), the allow/forbid lists and static tests, the stateless Streamable HTTP glue
(`handleMcpHttpRequest`), the `/api/mcp` route (mcp-scope token, ai users only), the AI changes routes,
and the tokens / AI changes page shells. Added dependency: `@modelcontextprotocol/sdk`.

## 1. Prerequisites from earlier phases
- [ ] `resolveApiToken` (phase 01) — the `mcp` scope only resolves for ai users
- [ ] `saveDraft` (phase 02) records `meta.versionId` in the audit entry when `via === 'mcp'`
- [ ] Tree operations (phase 05) — the write tools use them

## 2. Server — `packages/mcp/src/server.ts`
- [ ] `createMcpServer` — register exactly `MCP_TOOLS`, defence-in-depth checks, error mapping

## 3. Tool handlers — `packages/mcp/src/tools.ts`
- [ ] read: `list_pages`, `get_page`, `list_block_types`, `get_layout`, `search_media`, `list_media_without_alt_text`
- [ ] write: `create_draft_page`, `add_block`, `update_block_props`, `move_block`, `remove_block_from_draft`, `set_alt_text`
- [ ] Turn the `it.todo` cases in `packages/mcp/src/tools.test.ts` into tests (in-memory transport:
      `InMemoryTransport.createLinkedPair()` from the SDK + a test ServiceContext)

## 4. CMS
- [ ] `apps/api/src/routes/admin/mcp.ts` — per-token rate limit (`rateLimit({ key: 'token' })`)
- [ ] Try it with Claude Code (`docs/mcp.md`)

## 5. AI changes — `packages/core/src/services/ai-changes.ts`
- [ ] `listAiChanges`
- [ ] `revertAiChange`

## 6. Admin UI — `apps/cms/app`
- [ ] `pages/tokens.vue` — list, create (raw token shown once, copy), expiry, revoke
- [ ] `pages/ai-changes.vue` — list, block-level diff, revert
