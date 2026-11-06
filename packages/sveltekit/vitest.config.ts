import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vitest/config'

/** The SvelteKit package's tests compile its `.svelte` components and render them on the server. */
export default defineConfig({
  plugins: [svelte()],
  test: {
    name: 'sveltekit',
    include: ['test/**/*.test.ts'],
    environment: 'node'
  }
})
