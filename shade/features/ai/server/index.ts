// The AI part's front door (decision 0004): the AI's changes, for their screen and undoing one, and the plugins' MCP
// tools that are on. The MCP server's HTTP handler is the API's alone and loaded lazily: `exports/mcp.ts`.
export { listAiChanges, revertAiChange } from './ai-changes.ts'
export { activeMcpTools, type PluginMcpTool } from './mcp/manifest.ts'
