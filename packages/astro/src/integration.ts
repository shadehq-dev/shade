import type { AstroIntegration } from 'astro'
import { envField } from 'astro/config'
import { contentSecurity, type ContentSecurityOptions } from './integrations/content-security.ts'
import { pluginSites } from './integrations/plugin-sites.ts'
import { searchIndex } from './integrations/search-index.ts'
import { fetchSiteAddress } from './integrations/site-address.ts'
import { staticMedia, type StaticMediaOptions } from './integrations/static-media.ts'
import { staticHost, staticHostOptions, type StaticHostName, type StaticHostOptions } from './static-host/index.ts'

export interface ShadeOptions {
  /** SHADE's address; default `SHADE_API_URL`, else `http://localhost:3000`. */
  apiUrl?: string
  /** Where media are downloaded from during the build; default `<apiUrl>/uploads`. Off with `false`. */
  media?: Partial<StaticMediaOptions> | false
  /** The Pagefind index for the site's search. Off with `false`. */
  search?: boolean
  /** A Content-Security-Policy in every built page. Off with `false`. */
  contentSecurity?: Partial<ContentSecurityOptions> | false
  /**
   * Plugin folders in development mode (`SHADE_DEV_PLUGINS`, decision 0007) whose site parts `astro dev` uses too,
   * next to those of the packages installed on SHADE.
   */
  devPlugins?: readonly string[]
  /** The site parts (`head`) of the server packages installed on SHADE. Off with `false` (a site that uses none). */
  plugins?: boolean
  /**
   * Writes the files a static host needs into the build (`_headers`, `_redirects`, and on Netlify the forwarding Edge
   * Function): `'cloudflare'` (Workers with static assets; the Worker is `@shadestack/cloudflare`'s) or `'netlify'`, or
   * with Netlify's forwarding targets (`{ host, accountApiUrl, siteServerUrl }`, default `ACCOUNT_API_URL` and
   * `SITE_SERVER_URL`). Default `SHADE_STATIC_HOST`; off (a build for Caddy) when neither is set.
   */
  staticHost?: StaticHostName | StaticHostOptions | false
}

/**
 * One integration for an Astro site on SHADE (decision 0017): `integrations: [shade()]` in `astro.config`.
 * - Takes Astro's `site` from SHADE's Site URL setting (decision 0017), unless `site` is set in `astro.config`.
 * - Fetches the site parts of the server packages installed on SHADE, compiled with the site
 *   (`virtual:shade/plugin-sites`).
 * - Declares the environment SHADE needs (`SHADE_API_URL`, `SHADE_API_TOKEN`, `SHADE_ACCOUNT_URL`,
 *   `SHADE_ISLAND_SECRET`, `SHADE_ISLAND_URL`, read through `astro:env/server`) and lets Vite compile SHADE's packages (they ship TypeScript and `.astro` source).
 * - Copies every image the pages use into the build (visitors never load from SHADE).
 * - Indexes the built pages for the site's search (Pagefind).
 * - Puts a Content-Security-Policy in every built page, with the hashes of its inline scripts.
 * - For a static host (`staticHost`), writes its headers, redirects and forwarding into the build. Last.
 */
export function shade(options: ShadeOptions = {}): AstroIntegration[] {
  const apiUrl = options.apiUrl ?? process.env.SHADE_API_URL ?? 'http://localhost:3000'
  const mediaBaseUrl = process.env.SHADE_MEDIA_BASE_URL || `${apiUrl}/uploads`
  const host = staticHostOptions(options.staticHost)
  const setup: AstroIntegration = {
    name: 'shade',
    hooks: {
      'astro:config:setup': async ({ config, command, logger, updateConfig }) => {
        if (!config.site) {
          try {
            updateConfig({ site: await fetchSiteAddress(apiUrl, process.env.SHADE_API_TOKEN || undefined) })
          } catch (error) {
            // A build needs SHADE anyway; `astro dev` starts without it and says why links lack the address.
            if (command === 'build') throw error
            logger.warn((error as Error).message)
          }
        }
        updateConfig({
          env: {
            schema: {
              SHADE_API_URL: envField.string({ context: 'server', access: 'public', default: 'http://localhost:3000' }),
              SHADE_API_TOKEN: envField.string({ context: 'server', access: 'secret', default: '' }),
              // Where visitors' browsers post (forms): the API's public role. Default: SHADE_API_URL.
              SHADE_ACCOUNT_URL: envField.string({ context: 'server', access: 'public', default: '' }),
              // Set: the build seals its server islands for the site's own island route (`/shade-island`, the
              // Cloudflare Worker's) instead of `server:defer`; the same value where that route runs.
              SHADE_ISLAND_SECRET: envField.string({ context: 'server', access: 'secret', default: '' }),
              // Where the sealed islands are rendered when not on the site's own origin: the site's Node server on the
              // instance (`https://islands.api.example.com`, plan FK1). The pages say it in
              // `<meta name="shade-island-url">`, and the policy lets them fetch from it.
              SHADE_ISLAND_URL: envField.string({ context: 'server', access: 'public', default: '' })
            }
          },
          // SHADE's packages ship their TypeScript source: Vite compiles them, in `astro dev` too (Node can't load them).
          vite: { ssr: { noExternal: [/^@shadestack\//] } }
        })
      }
    }
  }
  return [
    setup,
    ...(options.plugins === false ? [] : [pluginSites({ apiUrl, ...(process.env.SHADE_API_TOKEN ? { token: process.env.SHADE_API_TOKEN } : {}), ...(options.devPlugins ? { devPlugins: options.devPlugins } : {}) })]),
    ...(options.media === false ? [] : [staticMedia({ mediaBaseUrl, ...(process.env.SITE_MEDIA_CACHE ? { cacheDir: process.env.SITE_MEDIA_CACHE } : {}), ...options.media })]),
    ...(options.search === false ? [] : [searchIndex()]),
    ...(options.contentSecurity === false
      ? []
      : [contentSecurity({ accountApiUrl: process.env.SHADE_ACCOUNT_URL || apiUrl, mediaBaseUrl, islandUrl: process.env.SHADE_ISLAND_URL || undefined, ...options.contentSecurity })]),
    ...(host ? [staticHost({ ...host, apiUrl, sealedIslands: Boolean(process.env.SHADE_ISLAND_SECRET && process.env.SHADE_ISLAND_URL), ...(process.env.SHADE_API_TOKEN ? { token: process.env.SHADE_API_TOKEN } : {}) })] : [])
  ]
}

export { contentSecurity, previewPolicy } from './integrations/content-security.ts'
export { pluginSites, PLUGIN_SITES_MODULE } from './integrations/plugin-sites.ts'
export { searchIndex } from './integrations/search-index.ts'
export { fetchSiteAddress } from './integrations/site-address.ts'
export { staticMedia } from './integrations/static-media.ts'
export { staticHost, writeStaticHostFiles, STATIC_HOSTS, type StaticHostName, type StaticHostOptions } from './static-host/index.ts'
