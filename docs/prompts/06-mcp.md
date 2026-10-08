# Phase 06: MCP server

Read CLAUDE.md and docs/ first. Scaffolding mode.

## Structure (packages/mcp)
- `McpToolSpec` type: name, description, required Action, readOnly flag, Zod input schema
- `MCP_TOOLS` array (complete definitions, handlers stubbed):
  - read: list_pages, get_page, list_block_types, get_globals, search_media, list_media_without_alt_text
  - write (drafts only): create_draft_page, add_block, update_block_props, move_block, remove_block_from_draft, set_alt_text
- `createMcpServer(contextFactory)` stub: registers exactly MCP_TOOLS using the official TypeScript SDK (ask before adding it)
- Never expose: publishing, deleting, users, roles, tokens, theme, settings, webhooks, audit log

## CMS wiring
- Streamable HTTP endpoint route, authenticated with an mcp-scope token belonging to an ai-role user, context `via: 'mcp'`

## Admin UI shells
- API tokens page (create shows the raw token once, revoke)
- "AI changes" page: table of AI-authored versions with diff and revert actions as TODOs

## Tests
- A test file with `it.todo()` cases proving every non-allowlisted action is unreachable via MCP

## Docs
- docs/mcp.md: how to create a token, connect Claude Desktop / Claude Code, and the exact list of what AI can and can't do

## Done when
- Typechecks; `docs/todo/06-mcp.md` exists
