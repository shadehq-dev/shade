/*
 * `@shadestack/core/plugins`: the plugin loader, switch and catalog (kernel/plugins), with every feature's manifest part
 * loaded first (manifest-parts.ts), and the parts of features the API reads per plugin.
 */
import './manifest-parts'

export * from '../kernel/plugins'
export { activeMcpTools, type PluginMcpTool } from '../features/ai/server/mcp/manifest'
