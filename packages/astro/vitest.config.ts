import { fileURLToPath } from 'node:url'
import type { AstroIntegration } from 'astro'
import { getViteConfig } from 'astro/config'
import { testWorkers } from '../../scripts/test-workers.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))

/**
 * The tree renderer uses server islands (a page's personal parts), which Astro accepts only with a server adapter. The tests
 * render components and deploy nothing: an adapter that only says it can serve.
 */
const testAdapter: AstroIntegration = {
  name: 'shade-test-adapter',
  hooks: {
    'astro:config:done': ({ setAdapter }) => setAdapter({
      name: 'shade-test-adapter',
      serverEntrypoint: 'shade-test-adapter/server',
      supportedAstroFeatures: { serverOutput: 'stable', staticOutput: 'stable', hybridOutput: 'stable' }
    })
  }
}

/**
 * The Astro package's component tests (the node tree's conformance suite, the site's `Image` and consent banner): Astro compiles the
 * `.astro` files and renders them (`astro/container`).
 */
export default getViteConfig({
  root,
  test: {
    name: 'astro',
    root,
    include: ['test/tree/**/*.test.ts', 'test/site/Image.test.ts', 'test/site/consent.test.ts'],
    environment: 'node',
    // As many at once as the root's projects: Vitest runs them together (scripts/test-workers.mjs).
    maxWorkers: testWorkers()
  }
}, { root, adapter: testAdapter })
