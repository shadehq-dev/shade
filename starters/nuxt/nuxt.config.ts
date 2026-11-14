// Every page reads SHADE per request (server rendering), so a publish shows at once and a build needs no SHADE.
export default defineNuxtConfig({
  // `<ShadeTree>` everywhere, the rendering core's stylesheet, SHADE's custom elements, the preview's headers and policy,
  // the island route and the rebuild route (`POST /shade-rebuild`). Part of "Pages made in SHADE" (README).
  modules: ['@shadestack/nuxt/module'],
  compatibilityDate: '2026-11-01',
  // SHADE's packages ship their TypeScript source, browser parts included: the server's types know the DOM's names.
  nitro: { typescript: { tsConfig: { compilerOptions: { lib: ['esnext', 'dom', 'dom.iterable'] } } } }
})
