import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import type { Config } from '../../config'

/** Only these extensions are ever served from the upload folder (the formats media can produce). */
const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'])

/**
 * /uploads/* — files of the local storage driver, for the admin (thumbnails, previews). The published
 * site does not use these URLs: the site build copies the images it needs (phase 08).
 * Absent with the S3 driver (files come from the bucket).
 */
export function uploadRoutes(config: Config) {
  const app = new Hono<AppEnv>()
  if (config.STORAGE_DRIVER !== 'local') return app

  return app
    .use('/*', async (c, next) => {
      const extension = c.req.path.split('.').pop()?.toLowerCase() ?? ''
      if (!ALLOWED_EXTENSIONS.has(extension)) return c.notFound()
      await next()
      c.header('cache-control', 'public, max-age=31536000, immutable')
      c.header('x-content-type-options', 'nosniff')
      c.header('content-security-policy', 'default-src \'none\'')
    })
    .use('/*', serveStatic({
      root: config.STORAGE_LOCAL_ROOT,
      rewriteRequestPath: path => path.replace(/^\/uploads/, '')
    }))
}
