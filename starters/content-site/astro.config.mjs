// @ts-check
import node from '@astrojs/node'
import { shade } from '@shadestack/astro/integration'
import { defineConfig, envField } from 'astro/config'

export default defineConfig({
  // Without `site`, shade() asks SHADE for its Site URL setting when the build starts.
  ...(process.env.SITE_URL ? { site: process.env.SITE_URL } : {}),
  // Pages read SHADE per request, through a short cache that a publish clears (`src/pages/shade-rebuild.ts`), so a build
  // needs no SHADE and a publish shows at once.
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // The rebuild route's token (server only, never in a page).
  env: { schema: { SHADE_REBUILD_TOKEN: envField.string({ context: 'server', access: 'secret', default: '' }) } },
  // SHADE's environment (SHADE_API_URL, SHADE_API_TOKEN). No website plugin: its site parts, the media copy and the
  // Pagefind index (for prerendered pages) are off; search asks SHADE's search instead.
  integrations: [shade({ plugins: false, media: false, search: false })]
})
