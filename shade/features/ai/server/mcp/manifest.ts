import { forPlugin } from '../../../../kernel/context.ts'
import { isPluginOn } from '../../../../kernel/plugins/switch.ts'
import { namespaceProblem } from '../../../../kernel/plugins/names.ts'
import { registerManifestPart } from '../../../../kernel/plugins/manifest-parts.ts'
import type { ActionClass } from '../../../../kernel/actions.ts'
import { CEILINGS } from '../../../../kernel/permissions.ts'
import type { McpToolSpec } from './spec.ts'
import { isMcpForbidden, MCP_TOOLS } from './tools.ts'

export interface PluginMcpTool {
  spec: McpToolSpec
  /**
   * `safe-for-ai`: registered on the MCP server (its action must be granted to `ai` and not be a
   * forbidden kind of action). `admin-only`: never exposed over MCP; kept for a future admin MCP surface.
   */
  exposure: 'safe-for-ai' | 'admin-only'
}

declare module '../../../../kernel/plugins/define' {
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

registerManifestPart({
  key: 'mcp',
  /**
   * `safe-for-ai` tools: a fixed action granted to `ai` (one of the plugin's own, or a verb of one of its own
   * collections that the collection's `access.ai` grants, decision 0012), never one MCP may not reach
   * (`isMcpForbidden`), name prefixed `<snake_name>_` (no collisions with core tools); read-only tools use a `.read`
   * action, and tools that write never do.
   */
  validate: (plugin, problems) => {
    const aiGrants = new Set<string>([
      ...plugin.permissions?.grants?.ai ?? [],
      ...(plugin.collections ?? []).flatMap(collection => (collection.access?.ai ?? []).map(verb => `collections.${collection.slug}.${verb}`))
    ])
    // The deletes of its own collections that say `aiDeletes` (decision 0010 point 4): allowed over MCP, as the ceiling
    // allows them once the collections are registered, unless the collection's own classes keep them from the AI.
    const aiDeletes = new Map<string, readonly ActionClass[]>((plugin.collections ?? []).filter(collection => collection.aiDeletes === true)
      .map(collection => [`collections.${collection.slug}.delete`, collection.classes ?? []]))
    const forbidden = (action: string) => {
      const classes = aiDeletes.get(action)
      return classes ? classes.some(cls => CEILINGS.ai.includes(cls)) : isMcpForbidden(action)
    }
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
      if (forbidden(spec.action)) problems.push(`${where}: action "${spec.action}" is never allowed over MCP`)
      if (spec.readOnly && !spec.action.endsWith('.read')) problems.push(`${where} is read-only but its action "${spec.action}" is not a read`)
      // A write gated only by a read action would let the AI write with read rights, unless the handler checks again.
      if (!spec.readOnly && spec.action.endsWith('.read')) problems.push(`${where} writes but its action "${spec.action}" is a read`)
    }
  },
  // Another plugin's tool of the same name (a tool registered by this plugin earlier is the catalog loading again).
  conflicts: plugin => (plugin.mcp?.tools ?? []).filter(tool => tool.exposure === 'safe-for-ai' && pluginTools.has(tool.spec.name) && pluginTools.get(tool.spec.name)!.plugin !== plugin.name)
    .map(tool => `MCP tool "${tool.spec.name}" is already registered`),
  reset: () => pluginTools.clear(),
  register: (plugin) => {
    for (const tool of plugin.mcp?.tools ?? []) {
      // Its handler runs in the context core makes for its plugin (`forPlugin`), a mark a plugin's code can't claim by
      // setting a field: what it reaches is its plugin's, which an `aiDeletes` collection's delete asks of it (decision
      // 0010 point 4).
      const { handler } = tool.spec
      if (tool.exposure === 'safe-for-ai') pluginTools.set(tool.spec.name, { plugin: plugin.name, spec: { ...tool.spec, handler: (ctx, input) => handler(forPlugin(ctx, plugin.name), input) } })
    }
  }
})
