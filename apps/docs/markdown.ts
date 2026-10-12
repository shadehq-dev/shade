import { posix } from 'node:path'

/**
 * What the docs site changes in a page's Markdown before parsing. The files themselves stay as they are, so they
 * read the same on GitHub.
 * `file` is the page's path relative to the docs folder, e.g. `decisions/index.md`.
 */
export function prepareDocsMarkdown(markdown: string, file: string): string {
  return absoluteDocsLinks(headingAsTitle(markdown), file)
}

/**
 * Docus shows a page's title and description above its content, taken from the first heading and paragraph, which
 * would then show twice. A page without front matter that starts with `# Title` gets that heading as its title in
 * front matter (and no description); the heading leaves the body. Pages with front matter are left as written.
 */
export function headingAsTitle(markdown: string): string {
  const text = markdown.charCodeAt(0) === 0xFEFF ? markdown.slice(1) : markdown // a byte order mark
  if (text.startsWith('---')) return markdown
  const match = /^\s*# (.+)\r?\n/.exec(text)
  if (!match) return markdown
  return `---\ntitle: ${JSON.stringify(match[1]!.trim())}\ndescription: ""\n---\n\n${text.slice(match[0].length).replace(/^\s+/, '')}`
}

/** Folders in `docs/` that are not published (content.config.ts): links to them lose their target on the site. */
export const unpublishedFolders = ['decisions', 'archive']

/**
 * Relative Markdown links between docs pages (`[Media](../2.pages-and-design/3.media.md)`) work on GitHub, but on
 * the site a folder's index page lives at `/guide` (no trailing slash), where the browser would resolve that link
 * wrongly. This turns every relative `.md` link into the page's absolute path on the site: the number prefixes that
 * order the sidebar are dropped, as Nuxt Content does (`2.guide/1.content/3.versions.md` is `/guide/content/versions`),
 * and an `index.md` becomes its folder. Anchors are kept; absolute paths, other schemes and non-Markdown links are
 * left. A link to an unpublished page (a decision record) keeps only its text.
 */
export function absoluteDocsLinks(markdown: string, file: string): string {
  const dir = posix.dirname(file.replaceAll('\\', '/'))
  return markdown.replace(/\[([^\]]*)\]\(([^)\s#]+\.md)(#[^)\s]*)?\)/g, (match, text: string, target: string, anchor = '') => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) return match
    const resolved = posix.normalize(posix.join(dir, target)).replace(/\.md$/, '')
    if (resolved.startsWith('..')) return match
    if (unpublishedFolders.includes(resolved.split('/')[0]!)) return text
    const path = resolved.split('/').map(part => part.replace(/^\d+\./, '')).join('/')
    return `[${text}](/${path === 'index' ? '' : path.replace(/\/index$/, '')}${anchor})`
  })
}
