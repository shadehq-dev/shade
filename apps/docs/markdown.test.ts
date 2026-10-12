import { describe, expect, it } from 'vitest'
import { absoluteDocsLinks, headingAsTitle, prepareDocsMarkdown } from './markdown'

describe('headingAsTitle', () => {
  it('moves the first heading into front matter, without a description', () => {
    expect(headingAsTitle('# Media\n\nThe media library holds every image.\n'))
      .toBe('---\ntitle: "Media"\ndescription: ""\n---\n\nThe media library holds every image.\n')
  })

  it('leaves pages with front matter, or without a heading first, as written', () => {
    const withFrontMatter = '---\ntitle: SHADE\n---\n\n# SHADE\n'
    expect(headingAsTitle(withFrontMatter)).toBe(withFrontMatter)
    expect(headingAsTitle('Intro first.\n\n# Later\n')).toBe('Intro first.\n\n# Later\n')
  })
})

describe('absoluteDocsLinks', () => {
  it('makes relative Markdown links absolute site paths, from the page\'s folder', () => {
    expect(absoluteDocsLinks('See [Media](3.media.md).', '2.guide/2.pages-and-design/1.pages.md'))
      .toBe('See [Media](/guide/pages-and-design/media).')
    expect(absoluteDocsLinks('[guide](../2.guide/index.md) and [collections](./2.collections.md#tables)', '3.developers/1.architecture.md'))
      .toBe('[guide](/guide) and [collections](/developers/collections#tables)')
    expect(absoluteDocsLinks('[home](../../index.md)', '2.guide/7.ai/1.assistants.md')).toBe('[home](/)')
  })

  it('drops the number prefixes that order the sidebar', () => {
    expect(absoluteDocsLinks('[issues](../4.project/2.known-issues.md#bugs)', '2.guide/index.md'))
      .toBe('[issues](/project/known-issues#bugs)')
  })

  it('keeps only the text of links to unpublished pages', () => {
    expect(absoluteDocsLinks('decision [0012](../../decisions/0012-foundation-services.md)', '2.guide/5.services/1.email.md'))
      .toBe('decision 0012')
    expect(absoluteDocsLinks('[old](archive/todo/01-auth.md)', 'index.md')).toBe('old')
  })

  it('leaves absolute paths, other schemes, other files and links outside the docs alone', () => {
    const text = '[a](/project/roadmap) [b](https://example.com/x.md) [c](image.png) [d](../../README.md) [e](#top)'
    expect(absoluteDocsLinks(text, '3.developers/1.architecture.md')).toBe(text)
  })
})

describe('prepareDocsMarkdown', () => {
  it('does both', () => {
    expect(prepareDocsMarkdown('# Guide\n\n| [Email](5.services/1.email.md) |\n', '2.guide/index.md'))
      .toBe('---\ntitle: "Guide"\ndescription: ""\n---\n\n| [Email](/guide/services/email) |\n')
  })
})
