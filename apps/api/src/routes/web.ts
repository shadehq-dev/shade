import type { Hono } from 'hono'
import type { Config } from '../config'
import * as admin from '../http/controllers/admin'
import * as icons from '../http/controllers/icons'
import * as uploads from '../http/controllers/uploads'
import type { AppEnv } from '../http/env'
import { routes } from '../http/router'

/**
 * Outside /api: the health check (every role); the uploaded files (local storage only) and the admin's icons
 * (admin role).
 */
export function webRoutes(app: Hono<AppEnv>, config: Config): void {
  /** Liveness probe for Docker/Coolify. Does not touch the database. */
  app.get('/health', c => c.json({ ok: true, role: config.SHADE_API_ROLE }))

  if (!config.serveAdmin) return
  if (config.STORAGE_DRIVER === 'local') {
    routes(app, { prefix: '/uploads' }).get('/*', uploads.headers, uploads.files(config))
  }
  routes(app).get('/_nuxt_icon/:collection', icons.lucideIcons)
}

/**
 * The admin screens (admin role; decision 0033), registered after every other route: any GET that no route answered
 * gets the admin's files or its page.
 */
export function adminRoutes(app: Hono<AppEnv>, config: Config): void {
  if (!config.serveAdmin) return
  routes(app).get('/*', admin.screens(config))
}
