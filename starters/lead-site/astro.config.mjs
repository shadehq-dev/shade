// @ts-check
import node from '@astrojs/node'
import { defineConfig, envField } from 'astro/config'

export default defineConfig({
  // The page reads its form from SHADE when it is asked for, so a published change shows at once and a build needs no
  // SHADE.
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  env: {
    schema: {
      // SHADE's address, which the page's server reads the form from.
      SHADE_API_URL: envField.string({ context: 'server', access: 'public', default: 'http://localhost:3000' }),
      // Where visitors' browsers send the form: SHADE's account API, or this site's own origin when a proxy sends
      // `/api/v1/account/*` there (empty).
      SHADE_ACCOUNT_URL: envField.string({ context: 'client', access: 'public', default: 'http://localhost:3000' }),
      // The form the page shows: its key in the forms plugin (Forms, the form's Key).
      LEAD_FORM_KEY: envField.string({ context: 'server', access: 'public', default: 'contact' }),
      // The page's language, for the form's texts and the messages after sending.
      SITE_LANGUAGE: envField.string({ context: 'server', access: 'public', default: 'en' })
    }
  }
})
