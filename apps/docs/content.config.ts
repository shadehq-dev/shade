import { resolve } from 'node:path'
import { defineCollection, defineContentConfig, z } from '@nuxt/content'

/**
 * The Markdown stays where it is, in the repository's `docs/` folder, so a pull request changes code and its docs
 * together. This replaces Docus' own collections (which read `content/` next to the app); the names `docs` and
 * `landing` are the ones Docus' pages query. Left out: `docs/decisions/` (the decision records, for whoever works on
 * SHADE itself, read in the repository) and `docs/archive/` (old checklists and prompts); markdown.ts drops links to
 * them. Each section folder's `.navigation.yml` gives its sidebar title and icon.
 */
const cwd = resolve(import.meta.dirname, '../../docs')

export default defineContentConfig({
  collections: {
    landing: defineCollection({
      type: 'page',
      source: { cwd, include: 'index.md' }
    }),
    docs: defineCollection({
      type: 'page',
      source: { cwd, include: '**/{*.md,.navigation.yml}', exclude: ['index.md', 'decisions/**', 'archive/**'] },
      schema: z.object({
        links: z.array(z.object({ label: z.string(), icon: z.string(), to: z.string(), target: z.string().optional() })).optional()
      })
    })
  }
})
