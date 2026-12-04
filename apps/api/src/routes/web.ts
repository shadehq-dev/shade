import type { ShadeModule } from '@shadestack/core/installed'
import { publicCollectionSchemas } from '@shadestack/core/services'
import type { Hono } from 'hono'
import { UNREADY_HEADER, unreadyOf } from '../bootstrap/lifecycle.ts'
import { readinessOf } from '../bootstrap/readiness.ts'
import type { Config } from '../config.ts'
import * as admin from '../http/controllers/admin.ts'
import * as icons from '../http/controllers/icons.ts'
import * as uploads from '../http/middleware/uploads.ts'
import type { AppEnv } from '../http/env.ts'
import { assertReadToken, contextFromToken } from '../http/middleware/auth.ts'
import { apiDocument, withCollections } from '../http/openapi.ts'
import { routes } from '../http/router.ts'
import { securityTxt } from '../http/security-txt.ts'

/** No modules under SHADE_MAINTENANCE: one array, so apiDocument's cache (one document per array) hits. */
const NO_PLUGINS: readonly ShadeModule[] = []

/** The readiness answer's path: Docker's health check, the proxy's and `shade update` wait on it (deploy/routes.ts). */
export const HEALTH_PATH = '/health'

/**
 * The health checks, on every container role (decision 0004 point 13). `GET /health/live`: the process answers, nothing else is
 * checked, so a restart is never caused by a database or Redis outage. `GET /health`, the readiness answer Docker's
 * HEALTHCHECK, the deploy template and the host's proxy call: 200 only when this container can do its role's work
 * (Postgres answers within a second, Redis is up, the image's migrations are applied, start-up is done and the
 * container is not stopping), else 503; the body names each check, up or down, and the role.
 */
export function healthRoute(app: Hono<AppEnv>, config: Config): void {
  app.get('/health/live', c => c.json({ ok: true, role: config.SHADE_API_ROLE }))
  let readiness: ReturnType<typeof readinessOf> | undefined
  app.get(HEALTH_PATH, async (c) => {
    readiness ??= readinessOf(c.var.runtime)
    const { ok, checks } = await readiness()
    const unready = unreadyOf(c.var.runtime.lifecycle)
    if (!ok && unready) c.header(UNREADY_HEADER, unready)
    return c.json({ ok, role: config.SHADE_API_ROLE, checks }, ok ? 200 : 503)
  })
}

/**
 * Outside /api: the health check (every role); the uploaded files (local storage only) and the admin's icons
 * (admin role). And the versioned API's OpenAPI document (decision 0003), on the admin and public container roles.
 */
export function webRoutes(app: Hono<AppEnv>, config: Config): void {
  healthRoute(app, config)
  /** Where to report a security hole (RFC 9116, decision 0018), on every role. */
  app.get('/.well-known/security.txt', c => c.body(securityTxt(config.securityContacts, new Date(), config.apiUrl), 200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' }))
  /**
   * What the account API's routes take, the modules' included, for clients in any framework. Public, like the
   * routes it describes. Kept until a module is switched (apiDocument). Served only once start-up is done, so the
   * modules have loaded: a load that fails stops start-up, and `runtime.plugins()` keeps its first answer.
   * With a token the content API takes (a read token only on the `public` role), the collection reads answer the
   * published entries of the collections it may read (KA17, decision 0003 point 16), never kept by a shared cache; an
   * invalid token is UNAUTHORIZED.
   */
  app.get('/api/v1/openapi.json', async (c) => {
    // With SHADE_MAINTENANCE=true no module is loaded (no database): core's routes only (decision 0004 point 14).
    if (config.SHADE_MAINTENANCE) return c.json(apiDocument(config, NO_PLUGINS))
    const document = apiDocument(config, (await c.var.runtime.plugins()).plugins)
    if (!c.req.header('authorization')) return c.json(document)
    const ctx = await contextFromToken(c, 'content')
    if (config.SHADE_API_ROLE === 'public') assertReadToken(ctx)
    c.header('cache-control', 'private, no-store')
    return c.json(withCollections(document, publicCollectionSchemas(ctx)))
  })

  if (!config.serveAdmin) return
  if (config.STORAGE_DRIVER === 'local') {
    routes(app, { prefix: '/uploads' }).get('/*', uploads.headers, uploads.files(config))
  }
  routes(app).get('/_nuxt_icon/:collection', icons.lucideIcons)
}

/**
 * The admin screens (admin role; decision 0004), registered after every other route: any GET that no route answered
 * gets the admin's files or its page.
 */
export function adminRoutes(app: Hono<AppEnv>, config: Config): void {
  if (!config.serveAdmin) return
  routes(app).get('/*', admin.screens(config))
}
