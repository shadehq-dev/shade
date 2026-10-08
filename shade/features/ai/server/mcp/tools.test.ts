import { ACTIONS } from '../../../../platform/actions'
import { describe, expect, it } from 'vitest'
import { MCP_ALLOWED_ACTIONS, MCP_COLLECTION_VERBS, MCP_FORBIDDEN_ACTIONS, MCP_TOOLS } from './tools'

describe('MCP tool surface (static)', () => {
  it('registers exactly the documented tools', () => {
    expect(MCP_TOOLS.map(tool => tool.name)).toEqual([
      'list_collections',
      'list_entries',
      'get_entry',
      'create_draft_entry',
      'update_draft_entry',
      'list_pages',
      'get_page',
      'list_block_types',
      'get_layout',
      'search_media',
      'list_media_without_alt_text',
      'create_draft_page',
      'add_block',
      'update_block_props',
      'move_block',
      'remove_block_from_draft',
      'set_alt_text'
    ])
  })

  it('has unique tool names', () => {
    expect(new Set(MCP_TOOLS.map(tool => tool.name)).size).toBe(MCP_TOOLS.length)
  })

  it('never uses a forbidden action', () => {
    for (const action of MCP_FORBIDDEN_ACTIONS) expect(MCP_ALLOWED_ACTIONS.has(action)).toBe(false)
  })

  it('classifies every action as allowed or forbidden (new actions must be decided explicitly)', () => {
    const readOnlyExtras = ['pages.read', 'media.read', 'theme.read'] // read-only, may be unused
    for (const action of ACTIONS) {
      const classified = MCP_ALLOWED_ACTIONS.has(action) || MCP_FORBIDDEN_ACTIONS.includes(action) || readOnlyExtras.includes(action)
      expect(classified, action).toBe(true)
    }
  })

  it('marks only tools with read actions as readOnly', () => {
    for (const tool of MCP_TOOLS) {
      const action = typeof tool.action === 'string' ? tool.action : tool.action({ collection: 'x' } as never)
      expect(tool.readOnly, tool.name).toBe(action.endsWith('.read'))
    }
  })

  it('computes only read/create/update actions for collection tools', () => {
    for (const tool of MCP_TOOLS) {
      if (typeof tool.action === 'string') continue
      const verb = tool.action({ collection: 'team-members' } as never).split('.').pop()
      expect(MCP_COLLECTION_VERBS, tool.name).toContain(verb)
    }
  })
})

describe('MCP server (runtime) — every non-allowlisted action is unreachable', () => {
  it.todo('lists exactly MCP_TOOLS via tools/list and nothing else (no resources, no prompts)')
  it.todo('rejects a call to an unknown tool name (e.g. publish_page, delete_page)')
  it.todo('refuses every tool when the actor is not an ai-role user, even an admin')
  it.todo('refuses every tool when ctx.via is not "mcp"')
  it.todo('returns FORBIDDEN when the ai role lacks the tool\'s action (e.g. after a permissions change)')
  it.todo('cannot publish: after add_block the page\'s publishedVersionId is unchanged')
  it.todo('cannot delete pages: remove_block_from_draft only creates a new draft version')
  it.todo('cannot edit the navigation, footer, theme, settings, users, tokens or deploy webhooks through any tool input')
  it.todo('collection tools refuse collections without the `ai` option, even when the permission exists')
  it.todo('update_draft_entry never changes the published version of an entry')
  it.todo('set_alt_text cannot change focal point or filename (FORBIDDEN from updateMedia)')
  it.todo('re-validates tool input server-side (invalid props → isError result, nothing saved)')
  it.todo('records every write with via "mcp" in the audit log and as the ai user\'s version')
  it.todo('an mcp token of a non-ai user is rejected by the HTTP route (401)')
  it.todo('a read-scope token cannot reach the MCP endpoint (401)')
})
