// @ts-check
import { defineConfig, envField } from 'astro/config'
import node from '@astrojs/node'
import { staticMedia } from './src/integrations/static-media.ts'

// Load the repo-root .env for local builds (Coolify injects real env vars in production).
try {
  process.loadEnvFile('../../.env')
} catch {}

export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  // Every page is prerendered; only routes with `export const prerender = false` (the preview) run on the server.
  output: 'static',
  adapter: node({ mode: 'standalone' }),
  integrations: [
    // Copies every image the published pages use into the build (visitors never hit the CMS).
    staticMedia({
      mediaBaseUrl: process.env.SHADE_MEDIA_BASE_URL || `${process.env.SHADE_API_URL || 'http://localhost:4000'}/uploads`
    })
  ],
  env: {
    schema: {
      SHADE_API_URL: envField.string({ context: 'server', access: 'public', default: 'http://localhost:4000' }),
      SHADE_API_TOKEN: envField.string({ context: 'server', access: 'secret', default: '' })
    }
  },
  vite: {
    // Packages that ship .astro source (blocks, modules): let Vite compile them instead of treating them as externals.
    ssr: { noExternal: ['@shadecms/blocks', '@shadecms/contact-form'] }
  }
})
