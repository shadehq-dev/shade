// @ts-check
import node from '@astrojs/node'
import { shade } from '@shadestack/astro/integration'
import { defineConfig } from 'astro/config'

export default defineConfig({
  // Without `site`, shade() asks SHADE for its Site URL setting when the build starts.
  ...(process.env.SITE_URL ? { site: process.env.SITE_URL } : {}),
  // Every page reads SHADE per request, so a publish shows at once and a build needs no SHADE. To prerender instead,
  // see the README.
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // SHADE's environment (SHADE_API_URL, SHADE_API_TOKEN, read with `astro:env/server`). The plugins' site parts, the
  // media copy and the search index are for prerendered pages, so they are off here.
  integrations: [shade({ plugins: false, media: false, search: false })]
})
