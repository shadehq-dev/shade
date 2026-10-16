import { isPluginOn } from '../../../../platform/plugins/switch'
import { namespaceProblem } from '../../../../platform/plugins/names'
import { registerPluginSlot } from '../../../../platform/plugins/slots'
import type { McpToolSpec } from './spec'
import { MCP_FORBIDDEN_ACTIONS, MCP_TOOLS } from './tools'

export interface PluginMcpTool {
  spec: McpToolSpec
  /**
   * `safe-for-ai`: registered on the MCP server (its action must be granted to `ai` and not be a
   * forbidden kind of action). `admin-only`: never exposed over MCP; kept for a future admin MCP surface.
   */
  exposure: 'safe-for-ai' | 'admin-only'
}

declare module '../../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    mcp?: {
      tools: PluginMcpTool[]
    }
  }
}

/** The `safe-for-ai` tools of the catalog's plugins, by tool name, with their plugin. */
const pluginTools = new Map<string, { plugin: string, spec: McpToolSpec }>()

/** MCP tools right now: core tools and the `safe-for-ai` tools of plugins that are on. */
export function activeMcpTools(): McpToolSpec[] {
  return [...MCP_TOOLS, ...[...pluginTools.values()].filter(tool => isPluginOn(tool.plugin)).map(tool => tool.spec)]
}

registerPluginSlot({
  key: 'mcp',
  /**
   * `safe-for-ai` tools: a fixed action granted to `ai`, not in MCP_FORBIDDEN_ACTIONS, name prefixed `<snake_name>_`
   * (no collisions with core tools); read-only tools use a `.read` action.
   */
  validate: (plugin, problems) => {
    const aiGrants = new Set<string>(plugin.permissions?.grants?.ai ?? [])
    const coreToolNames = new Set(MCP_TOOLS.map(tool => tool.name))
    for (const { spec, exposure } of plugin.mcp?.tools ?? []) {
      if (exposure !== 'safe-for-ai') continue
      const where = `MCP tool "${spec.name}"`
      const problem = namespaceProblem(plugin.name, 'MCP tool', spec.name, 'snake')
      if (problem) problems.push(problem)
      if (coreToolNames.has(spec.name)) problems.push(`${where} collides with a core tool`)
      if (typeof spec.action !== 'string') {
        problems.push(`${where} needs a fixed action to be safe for AI`)
        continue
      }
      if (!aiGrants.has(spec.action)) problems.push(`${where}: action "${spec.action}" is not granted to ai`)
      if ((MCP_FORBIDDEN_ACTIONS as readonly string[]).includes(spec.action)) problems.push(`${where}: action "${spec.action}" is never allowed over MCP`)
      if (spec.readOnly && !spec.action.endsWith('.read')) problems.push(`${where} is read-only but its action "${spec.action}" is not a read`)
    }
  },
  // Another plugin's tool of the same name (a tool registered by this plugin earlier is the catalog loading again).
  conflicts: plugin => (plugin.mcp?.tools ?? []).filter(tool => tool.exposure === 'safe-for-ai' && pluginTools.has(tool.spec.name) && pluginTools.get(tool.spec.name)!.plugin !== plugin.name)
    .map(tool => `MCP tool "${tool.spec.name}" is already registered`),
  reset: () => pluginTools.clear(),
  register: (plugin) => {
    for (const tool of plugin.mcp?.tools ?? []) {
      if (tool.exposure === 'safe-for-ai') pluginTools.set(tool.spec.name, { plugin: plugin.name, spec: tool.spec })
    }
  }
})
