/**
 * `@shadestack/render/conformance`: the conformance suite (decision 0017) for the four renderers and any other one. For
 * each fixture, resolve its input (`fixtureResult`: `resolvePage`, then what a fixture tampers with), render the result
 * with the renderer, and compare `normalizeHtml` of both with the fixture's HTML. The core's own HTML (`pageHtml`) is held to it too. `DEFERRED_FIXTURES`:
 * a static page's deferred server islands, its placeholders and the island route's answers (Next, Nuxt, SvelteKit).
 */
export { CONFORMANCE_ISLAND_SECRET, CONFORMANCE_WORDS, DEFERRED_FIXTURES, FIXTURES, fixtureResult, withoutTokens, type DeferredFixture, type Fixture } from './fixtures.ts'
export { normalizeHtml } from './normalize.ts'
