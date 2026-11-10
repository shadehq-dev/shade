/**
 * `@shadestack/a11y`: the website editor's accessibility checker (decision 0016, editor plan B6). Framework-free; it
 * reads `@shadestack/tree`'s node trees and `@shadestack/styles`' styles and depends on nothing else.
 *
 * `checkAccessibility({ page, layout, components, styles, languages })` gives `{ errors, warnings }`. **Errors block
 * publishing** (`canPublish`); warnings are shown and don't. Only WCAG 2.1 AA failures and what the checker can't read
 * are errors; what WCAG doesn't require, however questionable, is a warning (decision 0016). The editor runs it as an editor works (in a Web Worker);
 * the publish service runs it on every publish (in a worker thread, with a time budget), and only that run decides.
 *
 * - **Where it looks** (`render.ts`): the rendered page: inside components (their trees, with the instance's slot
 *   content and properties, an unset property rendering nothing), and through every branch of every If and Each, which
 *   `branches.ts` reads (what can show together, what repeats, what is there in every branch). Bounded in work.
 * - **The rules** (`rules.ts`, `RULES`, with their severities): headings (`headings.ts`), nesting on the rendered
 *   page, first children, ids, references and landmarks (`structure.ts`), alt texts, names, labels, controls a
 *   keyboard can reach and hidden focus (`content.ts`), the language of parts (`language.ts`), contrast in every mode
 *   (gradients and the colour below images too) and focus styles that show (`styling.ts`).
 * - **The renderers' contract** (`@shadestack/render/renderer-contract.json`, in render's conformance suite): what the
 *   checker assumes a renderer renders; the suite holds every renderer to it, `contract.test.ts` the checker.
 * - **The issues** (`model.ts`): each with its rule, severity and message, the node it concerns in the tree that holds
 *   it, and the component instances the page reaches it through.
 */
export * from './rules.ts'
export * from './model.ts'
export { checkAccessibility } from './check.ts'
export { quote, MAX_QUOTE } from './report.ts'
