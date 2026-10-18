import { fileURLToPath } from 'node:url'
import type { AstroIntegration } from 'astro'
import { getViteConfig } from 'astro/config'

const root = fileURLToPath(new URL('.', import.meta.url))

/**
 * The block renderer uses server islands (personal blocks), which Astro accepts only with a server adapter. The tests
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
 * The Astro package's component tests (the blocks' parity test, the node tree's conformance suite): Astro compiles the
 * `.astro` files and renders them (`astro/container`).
 */
export default getViteConfig({
  root,
  test: {
    name: 'astro',
    root,
    include: ['src/blocks/**/*.test.ts', 'src/tree/**/*.test.ts'],
    environment: 'node'
  }
}, { root, adapter: testAdapter })
