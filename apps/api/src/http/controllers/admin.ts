import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { moduleContentSources } from '@shadestack/core/installed'
import type { Config } from '../../config.ts'
import { adminPolicy } from '../csp.ts'
import type { Ctx } from '../env.ts'

/*
 * The admin screens (routes/web.ts, admin role; decision 0004): the files `nuxt generate` built, served on the same
 * origin as /api, so the session cookie and passkeys work without CORS. The admin is a single-page app: a path that
 * is not a file gets the app's page (`200.html`), and the browser routes it.
 */

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
}

/** Paths the API owns: never answered with the admin's page. */
const API_PREFIXES = ['/api/', '/uploads/', '/_nuxt_icon/']

interface Page {
  body: Uint8Array<ArrayBuffer>
  policy: string
}

/** The files never change while the process runs (they come with the image): pages are read and hashed once. */
const pages = new Map<string, Page>()

async function fileAt(root: string, path: string): Promise<string | null> {
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return null
  }
  const file = normalize(join(root, decoded))
  if (file !== root && !file.startsWith(root + sep)) return null
  const info = await stat(file).catch(() => null)
  return info?.isFile() ? file : null
}

/** The admin screens' files, and their page for every other path. */
export function screens(config: Config) {
  const root = normalize(config.ADMIN_DIST)

  // Kept per file and framed origins: the policy lets the admin frame what modules' screens frame (a preview server),
  // whose address is a setting.
  async function page(file: string, frameOrigins: readonly string[]): Promise<Page> {
    const key = `${file} ${frameOrigins.join(' ')}`
    const cached = pages.get(key)
    if (cached) return cached
    const body = new Uint8Array(await readFile(file))
    const html = new TextDecoder().decode(body)
    const policy = adminPolicy({ html, mediaBaseUrl: config.storageBaseUrl, frameOrigins, sources: moduleContentSources('admin') })
    const result = { body, policy }
    pages.set(key, result)
    return result
  }

  // With an address of its own (SHADE_ADMIN_URL), the admin is opened only there: its sign-in cookie and passkeys
  // belong to that host. Elsewhere (the API's address) a screen leads there, path and query kept.
  const admin = new URL(config.adminUrl)
  const ownAddress = admin.host !== new URL(config.apiUrl).host

  return async function serve(c: Ctx) {
    const path = c.req.path
    if (path === '/api' || API_PREFIXES.some(prefix => path.startsWith(prefix))) return c.notFound()
    if (ownAddress && new URL(c.req.url).host !== admin.host) {
      const { pathname, search } = new URL(c.req.url)
      return c.redirect(`${admin.origin}${pathname}${search}`, 308)
    }

    let file = await fileAt(root, path === '/' ? '/index.html' : path)
    // A route of the app (no extension): its page. A missing file (a script, an image) stays a 404.
    if (!file && !extname(path)) file = await fileAt(root, '/200.html') ?? await fileAt(root, '/index.html')
    if (!file) return c.notFound()

    const type = TYPES[extname(file)] ?? 'application/octet-stream'
    if (type.startsWith('text/html')) {
      const { body, policy } = await page(file, await c.var.runtime.adminFrames().catch(() => []))
      c.header('content-security-policy', policy)
      c.header('cache-control', 'no-cache')
      return c.body(body, 200, { 'content-type': type })
    }
    // Built scripts and styles carry a content hash in their name.
    c.header('cache-control', path.startsWith('/_nuxt/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600')
    return c.body(new Uint8Array(await readFile(file)), 200, { 'content-type': type })
  }
}
