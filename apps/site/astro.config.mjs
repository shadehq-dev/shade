// @ts-check
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { defineConfig, envField } from 'astro/config'
import node from '@astrojs/node'
import { staticMedia } from './src/integrations/static-media.ts'
import { searchIndex } from './src/integrations/search-index.ts'
import { contentSecurity } from './src/integrations/content-security.ts'

// Load the repo-root .env for local builds (Coolify injects real env vars in production). Variables that are
// already set win, so a build can be pointed elsewhere from the command line.
try {
  for (const [name, value] of Object.entries(parseEnv(readFileSync('../../.env', 'utf8')))) process.env[name] ??= value
} catch {
  // No .env file: use the environment as it is.
}

export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  // The site runner builds each version into a folder of its own (runner/runner.mjs).
  ...(process.env.SITE_OUT_DIR ? { outDir: process.env.SITE_OUT_DIR } : {}),
  // Every page is prerendered; only routes with `export const prerender = false` (the preview) run on the server.
  output: 'static',
  adapter: node({ mode: 'standalone' }),
  integrations: [
    // Copies every image the published pages use into the build (visitors never hit the CMS).
    staticMedia({
      mediaBaseUrl: process.env.SHADE_MEDIA_BASE_URL || `${process.env.SHADE_API_URL || 'http://localhost:3000'}/uploads`,
      // The runner keeps downloaded media between builds, so a rebuild only downloads new files.
      ...(process.env.SITE_MEDIA_CACHE ? { cacheDir: process.env.SITE_MEDIA_CACHE } : {})
    }),
    // Indexes the built pages for the Search block (Pagefind, decision 0020).
    searchIndex(),
    // A Content-Security-Policy in every page, with the hashes of its inline scripts. Last, so nothing changes the
    // pages after it.
    contentSecurity({
      visitorApiUrl: process.env.SHADE_VISITOR_URL || process.env.SHADE_API_URL || 'http://localhost:3000',
      // Live data blocks (decision 0014) show items' images straight from the CMS.
      mediaBaseUrl: process.env.SHADE_MEDIA_BASE_URL || `${process.env.SHADE_API_URL || 'http://localhost:3000'}/uploads`
    })
  ],
  env: {
    schema: {
      SHADE_API_URL: envField.string({ context: 'server', access: 'public', default: 'http://localhost:3000' }),
      SHADE_API_TOKEN: envField.string({ context: 'server', access: 'secret', default: '' }),
      // Where visitors' browsers post (forms): the API's public role. Default: SHADE_API_URL.
      SHADE_VISITOR_URL: envField.string({ context: 'server', access: 'public', default: '' })
    }
  },
  vite: {
    // Packages that ship .astro source (blocks, modules): let Vite compile them instead of treating them as externals.
    ssr: { noExternal: ['@shadecms/shade'] }
  }
})
