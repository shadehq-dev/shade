import type { MiddlewareHandler } from 'hono'
import type { AppEnv, Ctx } from '../env.ts'

/**
 * Route middleware for a change to which untrusted plugins run (decision 0011, review API 4): installing or removing
 * one, switching a plugin on or off. The service announces the change, and every container reloads its sandbox when
 * the message arrives; this container reloads before it answers, so the admin's next request already finds the
 * plugin running, or gone. Only after a change that succeeded.
 */
export function reloadsSandbox(action: (c: Ctx) => string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const at = Date.now()
    await next()
    if (c.error || !c.res.ok) return
    await c.var.runtime.reloadUntrustedPlugins({ action: action(c), steps: { 'saving the change': Date.now() - at } })
  }
}
