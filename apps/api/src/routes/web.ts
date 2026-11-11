import type { ShadePlugin } from '@shadestack/core/plugins'
import type { Hono } from 'hono'
import { readinessOf } from '../bootstrap/readiness.ts'
import type { Config } from '../config.ts'
import * as admin from '../http/controllers/admin.ts'
import * as icons from '../http/controllers/icons.ts'
import * as uploads from '../http/middleware/uploads.ts'
import type { AppEnv } from '../http/env.ts'
import { apiDocument } from '../http/openapi.ts'
import { routes } from '../http/router.ts'
import { securityTxt } from '../http/security-txt.ts'
import { log } from '@shadestack/core/services'

/** The one array every failed load describes: apiDocument keeps its document per array, so the cache hits. */
const NO_PLUGINS: readonly ShadePlugin[] = []

/**
 * The health checks, on every container role (decision 0034). `GET /health/live`: the process answers, nothing else is
 * checked, so a restart is never caused by a database or Redis outage. `GET /health`, the readiness answer Docker's
 * HEALTHCHECK, the deploy template and the host's proxy call: 200 only when this container can do its role's work
 * (Postgres answers within a second, Redis is up, the image's migrations are applied, start-up is done and the
 * container is not stopping), else 503; the body names each check, up or down, and the role.
 */
export function healthRoute(app: Hono<AppEnv>, config: Config): void {
  app.get('/health/live', c => c.json({ ok: true, role: config.SHADE_API_ROLE }))
  let readiness: ReturnType<typeof readinessOf> | undefined
  app.get('/health', async (c) => {
    readiness ??= readinessOf(c.var.runtime)
    const { ok, checks } = await readiness()
    return c.json({ ok, role: config.SHADE_API_ROLE, checks }, ok ? 200 : 503)
  })
}

/**
 * Outside /api: the health check (every role); the uploaded files (local storage only) and the admin's icons
 * (admin role). And the versioned API's OpenAPI document (decision 0004), on the admin and public container roles.
 */
export function webRoutes(app: Hono<AppEnv>, config: Config): void {
  healthRoute(app, config)
  /** Where to report a security hole (RFC 9116, decision 0019), on every role. */
  app.get('/.well-known/security.txt', c => c.body(securityTxt(config.securityContacts, new Date(), config.apiUrl), 200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' }))
  /**
   * What the user API's routes take, the plugins' included, for clients in any framework. Public, like the
   * routes it describes. Kept until a plugin is switched (apiDocument); when the plugins could not be loaded, core's
   * own routes are still described (the plugins' routes answer the error themselves).
   */
  let reported = false
  app.get('/api/v1/openapi.json', async (c) => {
    // With SHADE_MAINTENANCE=true no plugin is loaded (no database): core's routes only (decision 0041).
    if (config.SHADE_MAINTENANCE) return c.json(apiDocument(config, NO_PLUGINS))
    const plugins = await c.var.runtime.plugins().then((loaded) => {
      // A load that works again ends the failure: the next one is logged too.
      reported = false
      return loaded.plugins
    }, (error: unknown) => {
      if (!reported) log.error('the plugins could not be loaded; describing only core\'s routes', { error })
      reported = true
      return NO_PLUGINS
    })
    return c.json(apiDocument(config, plugins))
  })

  if (!config.serveAdmin) return
  if (config.STORAGE_DRIVER === 'local') {
    routes(app, { prefix: '/uploads' }).get('/*', uploads.headers, uploads.files(config))
  }
  routes(app).get('/_nuxt_icon/:collection', icons.lucideIcons)
}

/**
 * The admin screens (admin role; decision 0002), registered after every other route: any GET that no route answered
 * gets the admin's files or its page.
 */
export function adminRoutes(app: Hono<AppEnv>, config: Config): void {
  if (!config.serveAdmin) return
  routes(app).get('/*', admin.screens(config))
}
