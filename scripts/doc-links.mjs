// The links in SHADE's Markdown files (`pnpm docs:links`): every relative link, and every link to a file of the docs
// repository on GitHub (`https://github.com/shadehq-dev/shade-docs/blob/<branch>/<path>`, or `tree/`), leads to a file
// or folder that exists. The docs' links are checked against the docs checkout next to this one: `../docs` in the SHADE
// workspace, or `../shade-docs`; without one they are left out, with a note. Anchors are not checked, nor links in code.
// test/scripts/doc-links.test.ts runs it over SHADE as it is.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** A link to a file of the docs repository on GitHub: its path in that repository. */
const DOCS_LINK = /^https:\/\/github\.com\/shadehq-dev\/shade-docs\/(?:blob|tree)\/[^/]+\/([^?#]*)/

/** The docs checkout next to a SHADE checkout (`../docs`, `../shade-docs`), or null. */
export function docsCheckout(checkout = root) {
  return ['docs', 'shade-docs'].map(name => join(checkout, '..', name)).find(dir => existsSync(join(dir, 'content'))) ?? null
}

/**
 * The link targets of a Markdown text, with their lines: inline links and images (`[text](target)`,
 * `[text](<target>)`) and reference definitions (`[name]: target`). Fenced code blocks and code spans are left out.
 */
export function linkTargets(text) {
  const found = []
  let fence = null
  for (const [index, raw] of text.split('\n').entries()) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(raw)
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null
      continue
    }
    if (marker) {
      fence = marker[1]
      continue
    }
    const line = raw.replace(/(`+)[\s\S]*?\1/g, '')
    for (const match of line.matchAll(/\]\(\s*(?:<([^>]*)>|([^)\s]+))/g)) found.push({ target: match[1] ?? match[2], line: index + 1 })
    const definition = /^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/.exec(line)
    if (definition) found.push({ target: definition[1], line: index + 1 })
  }
  return found
}

/**
 * Where a link leads, as a path to check: `{ repo: 'own' | 'docs', path }`, the path from that repository's root;
 * null for what is not checked (another site, an email address, an anchor alone).
 */
export function linkPath(file, target) {
  const docs = DOCS_LINK.exec(target)
  if (docs) return { repo: 'docs', path: decodeURIComponent(docs[1]).replace(/\/$/, '') }
  if (target.startsWith('#') || target.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(target)) return null
  const bare = decodeURIComponent(target.replace(/[?#].*$/, ''))
  if (!bare) return null
  // GitHub reads `/path` from the repository's root.
  const path = bare.startsWith('/') ? bare.slice(1) : join(dirname(file), bare)
  return { repo: 'own', path: normalize(path).split(sep).join('/').replace(/\/$/, '') }
}

/**
 * The broken links of one file, as `file:line: target`, and how many docs links were left out without a docs
 * checkout. `file` is the path from `checkout`.
 */
export function brokenLinks(file, text, { checkout = root, docs = docsCheckout(checkout) } = {}) {
  const broken = []
  let skipped = 0
  for (const { target, line } of linkTargets(text)) {
    const link = linkPath(file, target)
    if (!link) continue
    if (link.repo === 'docs' && !docs) {
      skipped++
      continue
    }
    const base = link.repo === 'docs' ? docs : checkout
    if (link.path.startsWith('..') || !existsSync(join(base, link.path))) broken.push(`${file}:${line}: ${target}`)
  }
  return { broken, skipped }
}

/** Every broken link in a checkout's Markdown files (tracked, and new ones not ignored, so never node_modules). */
export function brokenLinksIn(checkout = root, docs = docsCheckout(checkout)) {
  const files = execFileSync('git', ['-C', checkout, 'ls-files', '-co', '--exclude-standard', '*.md'], { encoding: 'utf8' })
    .split('\n').filter(Boolean)
  const result = { broken: [], skipped: 0 }
  for (const file of files) {
    if (!existsSync(join(checkout, file))) continue // deleted in the working tree
    const { broken, skipped } = brokenLinks(file, readFileSync(join(checkout, file), 'utf8'), { checkout, docs })
    result.broken.push(...broken)
    result.skipped += skipped
  }
  return result
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const docs = docsCheckout()
  const { broken, skipped } = brokenLinksIn(root, docs)
  if (skipped) console.info(`${skipped} links to shade-docs not checked: no docs checkout at ../docs or ../shade-docs.`)
  for (const link of broken) console.error(`Broken link: ${link}`)
  if (broken.length) process.exitCode = 1
  else console.info(`Every link in SHADE's Markdown leads to a file${docs ? ', the docs\' too' : ''}.`)
}
