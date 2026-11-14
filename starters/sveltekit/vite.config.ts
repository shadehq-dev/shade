import adapter from '@sveltejs/adapter-node'
import { sveltekit } from '@sveltejs/kit/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [sveltekit({
    adapter: adapter(),
    // SvelteKit marks its own scripts only with `csp`, and the editor's preview allows no other inline script
    // (README: "Pages made in SHADE"). Pages rendered per request get a nonce, prerendered ones a hash.
    csp: { mode: 'auto', directives: { 'script-src': ['self'] } }
  })],
  // SHADE's packages ship their TypeScript and Svelte source: Vite compiles them.
  ssr: { noExternal: [/^@shadestack\//] }
})
