// @ts-check
import node from '@astrojs/node'
import { defineConfig, envField } from 'astro/config'

export default defineConfig({
  // Every page reads SHADE when it is asked for, so a build needs no SHADE.
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  env: {
    schema: {
      // SHADE's address, and a data token for the stock collection with write access (server only, never in a page).
      SHADE_API_URL: envField.string({ context: 'server', access: 'secret', default: 'http://localhost:3000' }),
      SHADE_DATA_TOKEN: envField.string({ context: 'server', access: 'secret', default: '' }),
      // The collection the tool shows, and its fields.
      STOCK_COLLECTION: envField.string({ context: 'server', access: 'public', default: 'stock' }),
      STOCK_TITLE_FIELD: envField.string({ context: 'server', access: 'public', default: 'title' }),
      STOCK_COUNT_FIELD: envField.string({ context: 'server', access: 'public', default: 'quantity' }),
      // The password the team signs in with (HTTP Basic, any user name). Without one the tool refuses every request,
      // except under `astro dev`.
      TOOL_PASSWORD: envField.string({ context: 'server', access: 'secret', default: '' })
    }
  }
})
