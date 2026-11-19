import type { AstroIntegration } from 'astro'
import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSiteClient } from '@shadestack/client/render'
import { EDGE_FUNCTION_PATH, edgeFunctionFile, forwardedPaths, forwardSource, headersFile, LANGUAGE_FOLDER, redirectsFile, STATIC_HOSTS, targetOrigin, type StaticHostName } from './files.ts'
import type { ForwardTargets } from '@shadestack/client/forward'

export { STATIC_HOSTS, type StaticHostName } from './files.ts'

export interface StaticHostOptions {
  host: StaticHostName
  /**
   * Netlify only: SHADE's account API, which `/api/v1/account/*` goes to; default `ACCOUNT_API_URL`. On Cloudflare the Worker
   * reads it when a request comes in (`wrangler.jsonc`), never the build.
   */
  accountApiUrl?: string
  /** Netlify only: the site's Node server, which `/_server-islands/*` goes to; default `SITE_SERVER_URL`. */
  siteServerUrl?: string
}

export interface StaticHostInput extends StaticHostOptions {
  /** SHADE's address and a read token, for the site's pages and redirects. */
  apiUrl: string
  token?: string
  /** The site's root, Netlify's base directory, where the Edge Function goes (`.netlify/v1/`); default the current folder. */
  root?: string
  /**
   * Whether the build sealed its server islands for an island route on the instance (`SHADE_ISLAND_SECRET` and
   * `SHADE_ISLAND_URL` set): a static host renders none itself.
   */
  sealedIslands?: boolean
  /** For tests. */
  fetch?: typeof fetch
}

/** The option as given (`'netlify'`, `{ host: 'netlify', … }`), else `SHADE_STATIC_HOST`; null when off. */
export function staticHostOptions(option: StaticHostName | StaticHostOptions | false | undefined, env: Record<string, string | undefined> = process.env): StaticHostOptions | null {
  if (option === false) return null
  const given = typeof option === 'string' ? { host: option } : option ?? (env.SHADE_STATIC_HOST ? { host: env.SHADE_STATIC_HOST as StaticHostName } : null)
  if (!given) return null
  if (!STATIC_HOSTS.includes(given.host)) throw new Error(`Not a static host SHADE writes files for: ${given.host} (one of ${STATIC_HOSTS.join(', ')})`)
  const accountApiUrl = given.accountApiUrl ?? env.ACCOUNT_API_URL
  const siteServerUrl = given.siteServerUrl ?? env.SITE_SERVER_URL
  return { host: given.host, ...(accountApiUrl ? { accountApiUrl } : {}), ...(siteServerUrl ? { siteServerUrl } : {}) }
}

/** The language folders of the build that have a not-found page (`en/404/index.html` or `en/404.html`). */
async function notFoundLanguages(outDir: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(outDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !LANGUAGE_FOLDER.test(entry.name)) continue
    for (const page of ['404.html', join('404', 'index.html')]) {
      if (await stat(join(outDir, entry.name, page)).catch(() => null)) {
        found.push(entry.name)
        break
      }
    }
  }
  return found.sort()
}

/**
 * Writes what a static host needs around the build (`dir`, the folder that is uploaded):
 * - `_headers`: the Caddyfile's security and cache headers;
 * - `_redirects`: the site's redirects in the host's format (and on Netlify the not-found rules);
 * - `<lang>/404.html` beside each `<lang>/404/index.html`, the not-found page both hosts look for in a folder;
 * - on Netlify, the forwarding when a target is known: an Edge Function in the site's root
 *   (`.netlify/v1/edge-functions/shade-forward.js`, outside `dir`; removed when no target is). On Cloudflare the
 *   Worker (`@shadestack/cloudflare`, set up in `wrangler.jsonc`, outside the build) only forwards, when switched on;
 *   the islands are rendered on the instance;
 * - and removes `redirects*.caddy` (Caddy's rules; a static host would serve them as a file).
 */
export async function writeStaticHostFiles(outDir: string, input: StaticHostInput, log: { info: (message: string) => void, warn: (message: string) => void }): Promise<void> {
  const targets: ForwardTargets = {}
  const accountApiUrl = targetOrigin(input.accountApiUrl, 'ACCOUNT_API_URL')
  const siteServerUrl = targetOrigin(input.siteServerUrl, 'SITE_SERVER_URL')
  if (accountApiUrl) targets.accountApiUrl = accountApiUrl
  if (siteServerUrl) targets.siteServerUrl = siteServerUrl

  const shade = createSiteClient({ baseUrl: input.apiUrl, token: input.token ?? '', ...(input.fetch ? { fetch: input.fetch } : {}) })
  const [pages, redirects] = await Promise.all([shade.pages(), shade.redirects()])

  const languages = await notFoundLanguages(outDir)
  for (const language of languages) {
    const nested = join(outDir, language, '404', 'index.html')
    if (await stat(nested).catch(() => null)) await copyFile(nested, join(outDir, language, '404.html'))
  }

  await writeFile(join(outDir, '_headers'), headersFile())
  const { text, dropped } = redirectsFile({ host: input.host, redirects, pagePaths: new Set(pages.map(page => page.path)), notFoundLanguages: languages })
  await writeFile(join(outDir, '_redirects'), text)
  if (dropped) log.warn(`[static host] ${dropped} redirects left out for ${input.host}'s limits; their old paths keep the meta-refresh page`)

  for (const file of await readdir(outDir)) {
    if (/^redirects.*\.caddy$/.test(file)) await rm(join(outDir, file))
  }

  if (input.host === 'cloudflare') {
    if (!input.sealedIslands) log.warn('[static host] SHADE_ISLAND_SECRET or SHADE_ISLAND_URL is not set: personal blocks keep their placeholder (they are rendered on the instance, never on Cloudflare)')
    log.info(`[static host] wrote cloudflare files: _headers, _redirects; not-found pages for ${languages.length ? languages.join(', ') : 'the default language only'}`)
    return
  }
  const forwarding = forwardedPaths(targets).length > 0
  const edgeFunction = join(input.root ?? process.cwd(), EDGE_FUNCTION_PATH)
  if (forwarding) {
    await mkdir(dirname(edgeFunction), { recursive: true })
    await writeFile(edgeFunction, edgeFunctionFile(await forwardSource(), targets))
  } else {
    await rm(edgeFunction, { force: true })
  }
  if (!targets.accountApiUrl) log.warn('[static host] ACCOUNT_API_URL is not set: /api/v1/account/* (forms, accounts) is not forwarded')
  if (!targets.siteServerUrl) log.warn('[static host] SITE_SERVER_URL is not set: personal blocks keep their placeholder')
  const extra = forwarding ? `, ${EDGE_FUNCTION_PATH} (in the site's root)` : ''
  log.info(`[static host] wrote netlify files: _headers, _redirects${extra}; not-found pages for ${languages.length ? languages.join(', ') : 'the default language only'}`)
}

/**
 * The files a static host needs around the build (`shade({ staticHost })`). Runs after the other build steps, so the
 * copied not-found pages carry their Content-Security-Policy and stay out of the search index. List it last.
 */
export function staticHost(input: StaticHostInput): AstroIntegration {
  let root: string | undefined
  return {
    name: 'shade-static-host',
    hooks: {
      'astro:config:done': ({ config }) => {
        root = fileURLToPath(config.root)
      },
      'astro:build:done': async ({ dir, logger }) => {
        await writeStaticHostFiles(fileURLToPath(dir), { ...input, ...(root ? { root } : {}) }, { info: message => logger.info(message), warn: message => logger.warn(message) })
      }
    }
  }
}
