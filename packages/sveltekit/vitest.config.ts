import { fileURLToPath } from 'node:url'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vitest/config'
import { testWorkers } from '../../scripts/test-workers.mjs'

/**
 * The SvelteKit package's tests compile its `.svelte` components and render them on the server, without SvelteKit:
 * its `$app/paths` is a fixture.
 */
export default defineConfig({
  plugins: [svelte()],
  resolve: { alias: { '$app/paths': fileURLToPath(new URL('test/testing/fixtures/app-paths.ts', import.meta.url)) } },
  test: {
    name: 'sveltekit',
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // As many at once as the root's projects: Vitest runs them together (scripts/test-workers.mjs).
    maxWorkers: testWorkers()
  }
})
