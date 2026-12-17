/*
 * `@shadestack/core/mcp`: the MCP server's HTTP handler, which the API loads lazily (only a request to /api/mcp needs
 * it). Exactly the names something outside core imports through this entry point.
 */
export { handleMcpHttpRequest } from '../modules/ai/ai/server/mcp/http.ts'
