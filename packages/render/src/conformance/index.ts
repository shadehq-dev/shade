/**
 * `@shadestack/render/conformance`: the conformance suite (decision 0017) for the four renderers and any other one. For
 * each fixture, resolve its input with `resolvePage`, render the result with the renderer, and compare
 * `normalizeHtml` of both with the fixture's HTML. The core's own HTML (`pageHtml`) is held to it too.
 */
export { FIXTURES, type Fixture } from './fixtures'
export { normalizeHtml } from './normalize'
