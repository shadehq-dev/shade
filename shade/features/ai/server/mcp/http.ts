import type { IncomingMessage, ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createMcpServer, type McpContextFactory, type McpServerOptions } from './server.ts'

/**
 * Handles one MCP Streamable HTTP request in stateless mode: a fresh server + transport per request
 * (`sessionIdGenerator: undefined`), so no session state lives in the API process.
 * The caller authenticates first and passes a context factory for the ai actor.
 * Writes the response itself.
 */
export async function handleMcpHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  body: unknown,
  contextFactory: McpContextFactory,
  options: McpServerOptions = {}
): Promise<void> {
  const server = createMcpServer(contextFactory, options)
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => {
    void transport.close()
    void server.close()
  })
  await server.connect(transport)
  await transport.handleRequest(req, res, body)
}
