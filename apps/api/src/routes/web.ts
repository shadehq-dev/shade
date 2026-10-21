import type { ShadePlugin } from '@shadestack/core/plugins'
import type { Hono } from 'hono'
import type { Config } from '../config'
import * as admin from '../http/controllers/admin'
import * as icons from '../http/controllers/icons'
import * as uploads from '../http/controllers/uploads'
import type { AppEnv } from '../http/env'
import { apiDocument } from '../http/openapi'
import { routes } from '../http/router'
import { securityTxt } from '../http/security-txt'

/** The one array every failed load describes: apiDocument keeps its document per array, so the cache hits. */
const NO_PLUGINS: readonly ShadePlugin[] = []

/**
 * Outside /api: the health check (every role); the uploaded files (local storage only) and the admin's icons
 * (admin role). And the versioned API's OpenAPI document (every role; decision 0004).
 */
export function webRoutes(app: Hono<AppEnv>, config: Config): void {
  /**
   * Liveness probe for Docker or the container host. Does not touch the database. Reports whether Redis answers
   * (decision 0003: every instance has one) within a second, `up` or `down`, without failing: a Redis that is away
   * does not make the process unhealthy, and its restart would not bring Redis back.
   */
  app.get('/health', async c => c.json({ ok: true, role: config.SHADE_API_ROLE, redis: await c.var.runtime.redis.healthy() ? 'up' : 'down' }))
  /** Where to report a security hole (RFC 9116, decision 0019), on every role. */
  app.get('/.well-known/security.txt', c => c.body(securityTxt(config.securityContacts, new Date(), config.PUBLIC_URL), 200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' }))
  /**
   * What the public and visitor routes take, the plugins' included, for clients in any framework. Public, like the
   * routes it describes. Kept until a plugin is switched (apiDocument); when the plugins could not be loaded, core's
   * own routes are still described (the plugins' routes answer the error themselves).
   */
  let reported = false
  app.get('/api/v1/openapi.json', async (c) => {
    const plugins = await c.var.runtime.plugins().then((loaded) => {
      // A load that works again ends the failure: the next one is logged too.
      reported = false
      return loaded.plugins
    }, (error: unknown) => {
      if (!reported) console.error('[openapi] the plugins could not be loaded; describing only core\'s routes', error)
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
