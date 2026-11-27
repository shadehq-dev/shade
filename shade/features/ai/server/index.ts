// The AI part's front door (decision 0003): the AI's changes, for their screen and undoing one, and the plugins' MCP
// tools that are on. The MCP server's HTTP handler is the API's alone and loaded lazily: `exports/mcp.ts`.
export { aiChangesInbox, countAiChangesAwaiting, listAiChanges, revertAiChange } from './ai-changes.ts'
export { activeMcpTools, type PluginMcpTool } from './mcp/manifest.ts'
