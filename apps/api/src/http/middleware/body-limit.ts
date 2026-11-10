import { bodyLimit } from 'hono/body-limit'
import type { MiddlewareHandler } from 'hono'
import { validation } from '@shadestack/core/services'
import type { Config } from '../../config.ts'
import type { AppEnv } from '../env.ts'

/**
 * The size limit for ordinary requests (BODY_LIMIT_BYTES, 1 MB by default): every route group starts with it.
 * The two media uploads have their own group with their own, larger limits (routes/api.ts).
 */
export const defaultBodyLimit = (config: Config): MiddlewareHandler<AppEnv> => bodyLimit({ maxSize: config.BODY_LIMIT_BYTES })

/** A size limit of its own for a route, whose refusal is a VALIDATION error with the admin's translation `key`. */
export const limitBody = (maxSize: number, key: string, message: string): MiddlewareHandler<AppEnv> => bodyLimit({
  maxSize,
  onError: () => {
    throw validation({ key }, message)
  }
})
