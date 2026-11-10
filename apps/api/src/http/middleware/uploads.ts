import { serveStatic } from '@hono/node-server/serve-static'
import type { MiddlewareHandler } from 'hono'
import { SVG_CSP } from '@shadestack/core/schema'
import type { Config } from '../../config.ts'
import type { AppEnv } from '../env.ts'

/** Only these extensions are ever served from the upload folder (the formats media can produce). */
const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'svg', 'pdf', 'woff2', 'mp4', 'webm', 'mp3', 'vtt'])

/** Video and audio, played by the browser's own player when opened on their own. */
const PLAYABLE = new Set(['mp4', 'webm', 'mp3'])

/*
 * /uploads/* (routes/web.ts) — files of the local storage driver, for the admin (thumbnails) and the site's /preview,
 * which runs on the site's origin: they are sent with `Cross-Origin-Resource-Policy: cross-origin` (bootstrap/app.ts;
 * the rest of the app is same-origin). The published site does not use these URLs: its build copies the images.
 * Absent with the S3 driver (files come from the bucket).
 */

/** Refuses other extensions, and sets the caching and security headers on what is served. */
export const headers: MiddlewareHandler<AppEnv> = async (c, next) => {
  const extension = c.req.path.split('.').pop()?.toLowerCase() ?? ''
  if (!ALLOWED_EXTENSIONS.has(extension)) return c.notFound()
  await next()
  c.header('cache-control', 'public, max-age=31536000, immutable')
  c.header('x-content-type-options', 'nosniff')
  // Images need nothing; a PDF needs the browser's viewer, and a video or audio file its player, which `default-src
  // 'none'` would block. An SVG, checked on upload, gets the SVG policy: opened on its own it runs and loads nothing, in
  // a sandbox of its own.
  if (extension === 'svg') c.header('content-security-policy', SVG_CSP)
  else if (extension !== 'pdf' && !PLAYABLE.has(extension)) c.header('content-security-policy', 'default-src \'none\'')
  // Captions (WebVTT) are text the static server has no type for: named `text/vtt`, so with `nosniff` and `default-src
  // 'none'` a browser never reads one as a page.
  if (extension === 'vtt' && c.res.ok) c.header('content-type', 'text/vtt; charset=utf-8')
  // A browser loads a web font or a captions track from another origin only with CORS: the site's /preview loads the
  // theme's fonts and a video's captions here.
  if (extension === 'woff2' || extension === 'vtt') c.header('access-control-allow-origin', '*')
}

/** The files themselves, from STORAGE_LOCAL_ROOT. */
export const files = (config: Config): MiddlewareHandler<AppEnv> => serveStatic({
  root: config.STORAGE_LOCAL_ROOT,
  rewriteRequestPath: path => path.replace(/^\/uploads/, '')
})
