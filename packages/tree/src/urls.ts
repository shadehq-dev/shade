/*
 * URLs in the tree pass a scheme allow-list (editor plan rule 3): no `javascript:`, `data:` or `vbscript:`, and no
 * tricks that browsers undo (a tab or newline inside the scheme, a backslash read as a slash). The rules are
 * `@shadestack/expressions`' (urls.ts), so the tree, the checker and the expressions' runtime apply the same ones:
 * `validateTree` checks literals when a tree is saved, and the URL texts a binding gives that are known then
 * (`knownUrlProblem`, through `createExpressionChecker`); the runtime's `url` and the renderers (B4) check what a
 * binding gives when the page is rendered or the island runs, since a bound URL is only known then.
 */
// From the expressions' evaluation entry, so the HTML allow-list (`@shadestack/tree/html`) loads in a browser without the
// type checker or the compilers.
export { LINK_SCHEMES, MAX_URL, MEDIA_SCHEMES, NEVER_SCHEMES, safeUrl, SITE_ONLY, urlProblem, WEB_SCHEMES } from '@shadestack/expressions/evaluation'
