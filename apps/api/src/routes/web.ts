import type { Hono } from 'hono'
import type { Config } from '../config'
import * as uploads from '../http/controllers/uploads'
import type { AppEnv } from '../http/env'
import { routes } from '../http/router'

/** Outside /api: the health check (every role) and the uploaded files (admin role, local storage only). */
export function webRoutes(app: Hono<AppEnv>, config: Config): void {
  /** Liveness probe for Docker/Coolify. Does not touch the database. */
  app.get('/health', c => c.json({ ok: true, role: config.SHADE_API_ROLE }))

  if (config.serveAdmin && config.STORAGE_DRIVER === 'local') {
    routes(app, { prefix: '/uploads' }).get('/*', uploads.headers, uploads.files(config))
  }
}
