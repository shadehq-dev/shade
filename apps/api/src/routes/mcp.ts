import type { Hono } from 'hono'
import { LIMITS } from '../http/limits.ts'
import type { Config } from '../config.ts'
import * as ai from '../http/controllers/ai.ts'
import type { AppEnv } from '../http/env.ts'
import { withToken } from '../http/middleware/auth.ts'
import { defaultBodyLimit } from '../http/middleware/body-limit.ts'
import { rateLimit } from '../http/middleware/protection.ts'
import { routes } from '../http/router.ts'

/** MCP for AI assistants (admin role): an `mcp` token of an active ai-role user, 120 calls a minute per token. */
export function mcpRoutes(app: Hono<AppEnv>, config: Config): void {
  routes(app, { prefix: '/api/mcp', middleware: [defaultBodyLimit(config), withToken('mcp'), rateLimit(LIMITS.mcp)] })
    .on(['GET', 'POST', 'DELETE'], '', ai.mcp)
}
