import { assertFeatureOn } from '@shadestack/core/plugins'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../env.ts'

/**
 * Route middleware for a group that belongs to an optional core feature (decision 0004, point 20.5): while an admin has the
 * feature switched off, the group's routes answer NOT_FOUND (404), as if they did not exist. Put it first in a group the
 * visitors reach, so nothing else (a body, a rate limit) is spent on a route that is off.
 */
export function featureOn(feature: string): MiddlewareHandler<AppEnv> {
  return async (_c, next) => {
    assertFeatureOn(feature)
    await next()
  }
}
