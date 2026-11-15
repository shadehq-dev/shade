/** The docs checkout next to a SHADE checkout (`../docs`, `../shade-docs`), or null. */
export function docsCheckout(checkout?: string): string | null
/** The link targets of a Markdown text with their lines, outside code. */
export function linkTargets(text: string): { target: string, line: number }[]
/** Where a link leads, from its repository's root; null for what is not checked. */
export function linkPath(file: string, target: string): { repo: 'own' | 'docs', path: string } | null
/** The broken links of one file (`file:line: target`), and how many docs links were left out without a docs checkout. */
export function brokenLinks(file: string, text: string, options?: { checkout?: string, docs?: string | null }): { broken: string[], skipped: number }
/** Every broken link in a checkout's Markdown files. */
export function brokenLinksIn(checkout?: string, docs?: string | null): { broken: string[], skipped: number }
