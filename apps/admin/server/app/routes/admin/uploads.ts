import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import type { Config } from '../../config'

/** Only these extensions are ever served from the upload folder (the formats media can produce). */
const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'pdf', 'woff2'])

/**
 * /uploads/* — files of the local storage driver, for the admin (thumbnails) and the site's /preview, which
 * runs on the site's origin: they are sent with `Cross-Origin-Resource-Policy: cross-origin` (app.ts; the rest
 * of the app is same-origin). The published site does not use these URLs: its build copies the images.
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
      // Images need nothing; a PDF needs the browser's viewer, which `default-src 'none'` would block.
      if (extension !== 'pdf') c.header('content-security-policy', 'default-src \'none\'')
      // A browser loads a web font from another origin only with CORS: the site's /preview loads the theme's fonts here.
      if (extension === 'woff2') c.header('access-control-allow-origin', '*')
    })
    .use('/*', serveStatic({
      root: config.STORAGE_LOCAL_ROOT,
      rewriteRequestPath: path => path.replace(/^\/uploads/, '')
    }))
}
