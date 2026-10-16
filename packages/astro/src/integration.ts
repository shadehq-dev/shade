import type { AstroIntegration } from 'astro'
import { envField } from 'astro/config'
import { contentSecurity, type ContentSecurityOptions } from './integrations/content-security'
import { pluginSites } from './integrations/plugin-sites'
import { searchIndex } from './integrations/search-index'
import { fetchSiteAddress } from './integrations/site-address'
import { staticMedia, type StaticMediaOptions } from './integrations/static-media'

export interface ShadeOptions {
  /** The CMS's address; default `SHADE_API_URL`, else `http://localhost:3000`. */
  apiUrl?: string
  /** Where media are downloaded from during the build; default `<apiUrl>/uploads`. Off with `false`. */
  media?: Partial<StaticMediaOptions> | false
  /** The Pagefind index for the Search block. Off with `false`. */
  search?: boolean
  /** A Content-Security-Policy in every built page. Off with `false`. */
  contentSecurity?: Partial<ContentSecurityOptions> | false
  /**
   * Plugin folders in development mode (`SHADE_DEV_PLUGINS`, decision 0044) whose blocks `astro dev` shows too, next
   * to those of the packages installed on the CMS.
   */
  devPlugins?: readonly string[]
  /** The blocks of the plugin packages installed on the CMS. Off with `false` (a site that uses none). */
  plugins?: boolean
}

/**
 * One integration for an Astro site on SHADE (decisions 0032, 0042): `integrations: [shade()]` in `astro.config`.
 * - Takes Astro's `site` from the CMS's Site URL setting (decision 0049), unless `site` is set in `astro.config`.
 * - Fetches the block components of the plugin packages installed on the CMS, compiled with the site
 *   (`virtual:shade/plugin-sites`).
 * - Declares the environment SHADE needs (`SHADE_API_URL`, `SHADE_API_TOKEN`, `SHADE_VISITOR_URL`, read through
 *   `astro:env/server`) and lets Vite compile SHADE's packages (they ship TypeScript and `.astro` source).
 * - Copies every image the pages use into the build (visitors never load from the CMS).
 * - Indexes the built pages for the Search block (Pagefind).
 * - Puts a Content-Security-Policy in every built page, with the hashes of its inline scripts. Last.
 */
export function shade(options: ShadeOptions = {}): AstroIntegration[] {
  const apiUrl = options.apiUrl ?? process.env.SHADE_API_URL ?? 'http://localhost:3000'
  const mediaBaseUrl = process.env.SHADE_MEDIA_BASE_URL || `${apiUrl}/uploads`
  const setup: AstroIntegration = {
    name: 'shade',
    hooks: {
      'astro:config:setup': async ({ config, command, logger, updateConfig }) => {
        if (!config.site) {
          try {
            updateConfig({ site: await fetchSiteAddress(apiUrl, process.env.SHADE_API_TOKEN || undefined) })
          } catch (error) {
            // A build needs the CMS anyway; `astro dev` starts without it and says why links lack the address.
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
              SHADE_VISITOR_URL: envField.string({ context: 'server', access: 'public', default: '' })
            }
          },
          vite: { ssr: { noExternal: ['@shadecms/shade', '@shadecms/client', '@shadecms/astro', '@shadecms/plugin-sdk'] } }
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
      : [contentSecurity({ visitorApiUrl: process.env.SHADE_VISITOR_URL || apiUrl, mediaBaseUrl, ...options.contentSecurity })])
  ]
}

export { contentSecurity, previewPolicy } from './integrations/content-security'
export { pluginSites, PLUGIN_SITES_MODULE } from './integrations/plugin-sites'
export { searchIndex } from './integrations/search-index'
export { fetchSiteAddress } from './integrations/site-address'
export { staticMedia } from './integrations/static-media'
