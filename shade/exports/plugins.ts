/*
 * `@shadestack/core/plugins`: the plugin loader, switch and catalog (kernel/plugins), with every feature's slot
 * loaded first (plugin-slots.ts), and the parts of features the API reads per plugin.
 */
import './plugin-slots'

export * from '../kernel/plugins'
export { activeMcpTools, type PluginMcpTool } from '../features/ai/server/mcp/plugin-slot'
