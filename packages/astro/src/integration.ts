import type { AstroIntegration } from 'astro'
import { envField } from 'astro/config'
import { contentSecurity, type ContentSecurityOptions } from './integrations/content-security'
import { searchIndex } from './integrations/search-index'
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
}

/**
 * One integration for an Astro site on SHADE (decisions 0032, 0042): `integrations: [shade()]` in `astro.config`.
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
      'astro:config:setup': ({ updateConfig }) => {
        updateConfig({
          env: {
            schema: {
              SHADE_API_URL: envField.string({ context: 'server', access: 'public', default: 'http://localhost:3000' }),
              SHADE_API_TOKEN: envField.string({ context: 'server', access: 'secret', default: '' }),
              // Where visitors' browsers post (forms): the API's public role. Default: SHADE_API_URL.
              SHADE_VISITOR_URL: envField.string({ context: 'server', access: 'public', default: '' })
            }
          },
          vite: { ssr: { noExternal: ['@shadecms/shade', '@shadecms/client', '@shadecms/astro'] } }
        })
      }
    }
  }
  return [
    setup,
    ...(options.media === false ? [] : [staticMedia({ mediaBaseUrl, ...(process.env.SITE_MEDIA_CACHE ? { cacheDir: process.env.SITE_MEDIA_CACHE } : {}), ...options.media })]),
    ...(options.search === false ? [] : [searchIndex()]),
    ...(options.contentSecurity === false
      ? []
      : [contentSecurity({ visitorApiUrl: process.env.SHADE_VISITOR_URL || apiUrl, mediaBaseUrl, ...options.contentSecurity })])
  ]
}

export { contentSecurity, previewPolicy } from './integrations/content-security'
export { searchIndex } from './integrations/search-index'
export { staticMedia } from './integrations/static-media'
