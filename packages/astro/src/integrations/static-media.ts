import type { AstroIntegration } from 'astro'
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface StaticMediaOptions {
  /** Where SHADE serves media, e.g. `https://admin.example.com/uploads` (or the S3/CDN base URL). */
  mediaBaseUrl: string
  /** Path inside the build output the files are copied to. Default `/media`. */
  publicPath?: string
  /**
   * A folder kept between builds (the runner's `<builds>/media-cache`): files found there are copied, not
   * downloaded again. Media keys are random and never rewritten, so a cached file never goes stale.
   */
  cacheDir?: string
}

/** Tags whose media URLs must be absolute: Open Graph and Twitter images, and structured data (JSON-LD). */
const ABSOLUTE = /<meta\s[^>]*>|<script\s[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi

/**
 * Makes the published site self-contained: after the build, every media file a page references is
 * downloaded into the static output and the HTML is rewritten to point at it. Visitors never request
 * SHADE — images are static files, cached and served like the pages (and by a CDN, if one is used).
 *
 * The /preview server does not go through this: drafts keep using SHADE's URLs (editors only).
 */
export function staticMedia(options: StaticMediaOptions): AstroIntegration {
  let siteUrl: string | undefined
  return {
    name: 'shade-static-media',
    hooks: {
      'astro:config:done': ({ config }) => {
        siteUrl = config.site
      },
      'astro:build:done': async ({ dir, logger }) => {
        await copyMediaIntoBuild({
          outDir: fileURLToPath(dir),
          mediaBaseUrl: options.mediaBaseUrl.replace(/\/+$/, ''),
          publicPath: options.publicPath ?? '/media',
          ...(siteUrl ? { siteUrl } : {}),
          ...(options.cacheDir ? { cacheDir: options.cacheDir } : {}),
          log: message => logger.info(message)
        })
      }
    }
  }
}

const REWRITTEN = /\.(html|xml|json|css|txt)$/i
const CONCURRENCY = 6

/**
 * Copies referenced media into the build and rewrites references.
 * - Walks every `.html`, `.xml`, `.json`, `.css` and `.txt` file under `outDir` and collects every URL starting
 *   with `mediaBaseUrl` (attributes, `srcset`, JSON-LD, inline styles: anything in the text).
 * - Downloads each unique file once (6 at a time, two retries) to `outDir + publicPath + <key>`, keeping the key
 *   path so names stay stable and cacheable. A missing file fails the build: a published page must not reference
 *   missing media. Keys are random and never rewritten, so a file already in the output, or in `cacheDir` (kept
 *   between builds), is not downloaded again; downloads are added to `cacheDir`.
 * - Rewrites each occurrence to `publicPath + <key>` (root-relative, so a CDN or another domain works), except in
 *   `<meta>` tags and JSON-LD, which need absolute URLs (`og:image`, `twitter:image`, structured data): there it
 *   is `siteUrl + publicPath + <key>`. Logs the number of files and bytes copied.
 */
export async function copyMediaIntoBuild(options: {
  outDir: string
  mediaBaseUrl: string
  publicPath: string
  /** The site's public URL (Astro's `site`), for the absolute URLs in `<meta>` tags and JSON-LD. */
  siteUrl?: string
  /** Kept between builds: files there are copied instead of downloaded. */
  cacheDir?: string
  log: (message: string) => void
  /** Injected for tests. */
  fetch?: typeof fetch
}): Promise<{ files: number, bytes: number }> {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const base = options.mediaBaseUrl.replace(/\/+$/, '')
  const publicPath = `/${options.publicPath.replace(/^\/+|\/+$/g, '')}`
  const pattern = new RegExp(`${escapeRegExp(base)}/([A-Za-z0-9._~%/-]+)`, 'g')

  const files = (await readdir(options.outDir, { recursive: true }))
    .map(name => join(options.outDir, String(name)))
    .filter(name => REWRITTEN.test(name))
  const keys = new Set<string>()
  const texts = new Map<string, string>()
  for (const file of files) {
    const text = await readFile(file, 'utf8')
    let found = false
    for (const match of text.matchAll(pattern)) {
      keys.add(match[1]!)
      found = true
    }
    if (found) texts.set(file, text)
  }

  let bytes = 0
  let copied = 0
  let cached = 0
  const queue = [...keys]
  const inside = (root: string, key: string) => {
    const path = join(root, ...decodeURIComponent(key).split('/'))
    if (!path.startsWith(root)) throw new Error(`Refusing media key outside the media folder: ${key}`)
    return path
  }
  async function worker() {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      const target = inside(join(options.outDir, publicPath), key)
      if (await stat(target).catch(() => null)) continue
      await mkdir(dirname(target), { recursive: true })
      const fromCache = options.cacheDir ? inside(options.cacheDir, key) : null
      if (fromCache && await stat(fromCache).catch(() => null)) {
        await copyFile(fromCache, target)
        cached++
        continue
      }
      const data = await download(fetchImpl, `${base}/${key}`)
      await writeFile(target, data)
      if (fromCache) {
        await mkdir(dirname(fromCache), { recursive: true })
        await writeFile(fromCache, data)
      }
      bytes += data.byteLength
      copied++
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, () => worker()))

  const absolute = options.siteUrl ? `${options.siteUrl.replace(/\/+$/, '')}${publicPath}` : publicPath
  const rewrite = (text: string, to: string) => text.replace(pattern, (_, key: string) => `${to}/${key}`)
  for (const [file, text] of texts) {
    await writeFile(file, rewrite(text.replace(ABSOLUTE, tag => rewrite(tag, absolute)), publicPath))
  }
  options.log(`[media] ${keys.size} files referenced, ${copied} downloaded (${Math.round(bytes / 1024)} KB), ${cached} from the cache`)
  return { files: keys.size, bytes }
}

async function download(fetchImpl: typeof fetch, url: string): Promise<Uint8Array> {
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetchImpl(url)
      if (response.status === 404) throw Object.assign(new Error(`Media not found: ${url}`), { final: true })
      if (!response.ok) throw new Error(`Media download failed (${response.status}): ${url}`)
      return new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      if ((error as { final?: boolean }).final) throw error
      lastError = error
    }
  }
  throw lastError
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
