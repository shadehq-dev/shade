import { describe, it } from 'vitest'

describe('validateModule', () => {
  it.todo('rejects a name that is not kebab-case or collides with a core namespace (pages, media, …)')
  it.todo('rejects tables not prefixed with <snake_name>_')
  it.todo('rejects block types not prefixed with <name>.')
  it.todo('rejects admin pages outside /modules/<name>/')
  it.todo('rejects actions outside the module namespace and grants of foreign actions')
  it.todo('rejects safe-for-ai MCP tools whose action is not granted to ai or is forbidden')
  it.todo('rejects duplicate method + path routes')
  it.todo('accepts the contact-form reference module')
})

describe('loadModules', () => {
  it.todo('rejects duplicate module names')
  it.todo('registers actions and grants (can() sees them afterwards)')
  it.todo('registers block definitions (getBlock returns them)')
  it.todo('exposes only safe-for-ai module tools next to MCP_TOOLS')
  it.todo('runs module migrations with a per-module migrations table only when migrate is true')
  it.todo('is all-or-nothing: a failing module leaves nothing registered')
})

describe('matchModuleRoute', () => {
  it.todo('matches method and exact path')
  it.todo('captures :param segments')
  it.todo('returns null for unknown module, path or method')
})
