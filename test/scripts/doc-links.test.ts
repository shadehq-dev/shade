import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { brokenLinks, brokenLinksIn, docsCheckout, linkPath, linkTargets } from '../../scripts/doc-links.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'shade-doc-links-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/* The links in SHADE's Markdown lead to files that exist, here and in the docs next to it (pnpm docs:links). */
describe('the links in SHADE\'s Markdown', () => {
  const checkout = join(scratch, 'shade')
  const docs = join(scratch, 'docs')
  mkdirSync(join(checkout, 'guides'), { recursive: true })
  mkdirSync(join(docs, 'content', '4.developers', '3.modules'), { recursive: true })
  writeFileSync(join(checkout, 'guides', 'setup.md'), '# Setup\n')
  writeFileSync(join(docs, 'content', '4.developers', '3.modules', 'index.md'), '# Writing a module\n')
  const docsUrl = 'https://github.com/shadehq-dev/shade-docs/blob/main/content'

  it('leads to a file in every link, here and in the docs checkout', () => {
    expect(brokenLinksIn()).toEqual({ broken: [], skipped: docsCheckout() ? 0 : expect.any(Number) as number })
  })

  it('finds a relative link or a docs link to a file that is not there', () => {
    const text = [
      '[Setup](guides/setup.md) and [old setup](guides/install.md#start).',
      `[Modules](${docsUrl}/4.developers/3.modules/index.md), [the folder](https://github.com/shadehq-dev/shade-docs/tree/main/content/4.developers/3.modules/)`,
      `[Known issues](${docsUrl}/4.project/2.known-issues.md)`,
      '[Outside](../elsewhere.md), [Site](https://example.org/x.md), [Mail](mailto:a@example.org), [Here](#setup)'
    ].join('\n')
    expect(brokenLinks('README.md', text, { checkout, docs })).toEqual({
      broken: [
        'README.md:1: guides/install.md#start',
        `README.md:3: ${docsUrl}/4.project/2.known-issues.md`,
        'README.md:4: ../elsewhere.md'
      ],
      skipped: 0
    })
  })

  it('reads links from the file\'s own folder, and `/path` from the repository\'s root', () => {
    expect(linkPath('guides/setup.md', '../README.md?plain=1#top')).toEqual({ repo: 'own', path: 'README.md' })
    expect(linkPath('guides/setup.md', '/guides/my%20notes.md')).toEqual({ repo: 'own', path: 'guides/my notes.md' })
    expect(brokenLinks('guides/other.md', '[Setup](setup.md) [Root](/guides/setup.md)', { checkout, docs }).broken).toEqual([])
  })

  it('leaves the docs links out, counted, without a docs checkout', () => {
    expect(brokenLinks('README.md', `[Gone](${docsUrl}/nowhere.md) [Gone too](missing.md)`, { checkout, docs: null }))
      .toEqual({ broken: ['README.md:1: missing.md'], skipped: 1 })
  })

  it('reads inline links, images and definitions, and no link in code', () => {
    const text = [
      '![Logo](brand/logo.svg "The logo") [Spaced](<my notes.md>)',
      '[ref]: guides/ref.md',
      'In code: `[not](a-link.md)`.',
      '```md',
      '[Nor](this.md)',
      '```',
      '[After](after.md)'
    ].join('\n')
    expect(linkTargets(text)).toEqual([
      { target: 'brand/logo.svg', line: 1 },
      { target: 'my notes.md', line: 1 },
      { target: 'guides/ref.md', line: 2 },
      { target: 'after.md', line: 7 }
    ])
  })
})
