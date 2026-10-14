import { bodyLimit } from 'hono/body-limit'
import type { MiddlewareHandler } from 'hono'
import type { Config } from '../../config'
import type { AppEnv } from '../env'

/**
 * The size limit for ordinary requests (BODY_LIMIT_BYTES, 1 MB by default): every route group starts with it.
 * The two media uploads have their own group with their own, larger limits (routes/api.ts).
 */
export const defaultBodyLimit = (config: Config): MiddlewareHandler<AppEnv> => bodyLimit({ maxSize: config.BODY_LIMIT_BYTES })
