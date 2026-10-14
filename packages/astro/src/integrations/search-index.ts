import type { AstroIntegration } from 'astro'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
// Loaded with the config: when the build is done Vite's module runner (which loaded this file) is closed.
import { close, createIndex } from 'pagefind'

/**
 * Site search (decisions 0012, 0020): after the build, Pagefind indexes the built pages into static files under
 * `/pagefind`, which the Search block queries in the visitor's browser. No server or database at runtime.
 * - Only `<main>` is indexed (the layout marks it `data-pagefind-body`), so header and footer do not match.
 * - Pages are grouped by their `<html lang>`, so each language searches its own pages.
 */
export function searchIndex(): AstroIntegration {
  return {
    name: 'shade-search-index',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const { index, errors } = await createIndex({})
        if (!index) throw new Error(`Pagefind could not start: ${errors.join(', ')}`)
        const outDir = fileURLToPath(dir)
        const added = await index.addDirectory({ path: outDir })
        if (added.errors.length) throw new Error(`Pagefind could not index the site: ${added.errors.join(', ')}`)
        const written = await index.writeFiles({ outputPath: join(outDir, 'pagefind') })
        if (written.errors.length) throw new Error(`Pagefind could not write the index: ${written.errors.join(', ')}`)
        logger.info(`[search] indexed ${added.page_count} pages`)
        await close()
      }
    }
  }
}
