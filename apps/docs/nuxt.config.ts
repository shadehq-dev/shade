import { prepareDocsMarkdown } from './markdown'

/**
 * SHADE's documentation site: Docus (Nuxt + Nuxt UI + Nuxt Content) over the Markdown in the repository's `docs/`
 * folder (see content.config.ts). A static build (`pnpm --filter @shadecms/docs generate`) served by Cloudflare
 * Pages behind Cloudflare Access; docs/3.developers/4.docs-site.md describes the setup.
 */
export default defineNuxtConfig({
  extends: ['docus'],
  site: {
    name: 'SHADE',
    url: 'https://shade-docs.rg-digital.dev'
  },
  hooks: {
    // Titles out of the body, relative links absolute (markdown.ts). The id is `<collection>/<path in docs/>`.
    'content:file:beforeParse'(ctx) {
      if (!ctx.file.id.endsWith('.md')) return
      ctx.file.body = prepareDocsMarkdown(ctx.file.body, ctx.file.id.slice(ctx.file.id.indexOf('/') + 1))
    }
  },
  // Private documentation behind Cloudflare Access: no indexing, no MCP endpoint, no generated share images.
  llms: { domain: 'https://shade-docs.rg-digital.dev', title: 'SHADE', description: 'SHADE documentation' },
  mcp: { enabled: false },
  ogImage: { enabled: false },
  robots: { groups: [{ userAgent: '*', disallow: ['/'] }] }
})
