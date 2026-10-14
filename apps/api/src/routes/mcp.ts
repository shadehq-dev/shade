import type { Hono } from 'hono'
import type { Config } from '../config'
import * as ai from '../http/controllers/ai'
import type { AppEnv } from '../http/env'
import { withToken } from '../http/middleware/auth'
import { defaultBodyLimit } from '../http/middleware/body-limit'
import { rateLimit } from '../http/middleware/protection'
import { routes } from '../http/router'

/** MCP for AI assistants (admin role): an `mcp` token of an active ai-role user, 120 calls a minute per token. */
export function mcpRoutes(app: Hono<AppEnv>, config: Config): void {
  routes(app, { prefix: '/api/mcp', middleware: [defaultBodyLimit(config), withToken('mcp'), rateLimit({ name: 'mcp', key: 'token', limit: 120, windowMs: 60_000 })] })
    .on(['GET', 'POST', 'DELETE'], '', ai.mcp)
}
