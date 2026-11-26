import { countRequest } from '@shadestack/core/services'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../env.ts'

/**
 * Counts a request to the content API or the account API for the instance's monthly count (decision 0004 point 15.5): one
 * counter per hour in Redis, added to Postgres by the worker. Counted only, never refused, and never waited for.
 */
export function countRequests(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    void countRequest(c.var.runtime.redis.ports.counters)
    await next()
  }
}
