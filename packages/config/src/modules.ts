import contactForm from '@shadecms/contact-form'
import { defineShadeConfig } from '@shadecms/shade/modules'

/**
 * Modules enabled on this instance. Server-only: manifests import database and service code.
 * Used by apps/admin (routes, permissions, migrations) and, at build time, by the admin's Nuxt module
 * (admin pages, sidebar). Blocks also need their Astro entry in apps/site/src/modules.ts. See docs/modules.md.
 */
export default defineShadeConfig({
  modules: [contactForm]
})
