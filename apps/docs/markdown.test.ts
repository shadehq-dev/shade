import { describe, expect, it } from 'vitest'
import { absoluteDocsLinks, headingAsTitle, prepareDocsMarkdown } from './markdown'

describe('headingAsTitle', () => {
  it('moves the first heading into front matter, without a description', () => {
    expect(headingAsTitle('# 0017 — One image\n\nEvery client runs the same images.\n'))
      .toBe('---\ntitle: "0017 — One image"\ndescription: ""\n---\n\nEvery client runs the same images.\n')
  })

  it('leaves pages with front matter, or without a heading first, as written', () => {
    const withFrontMatter = '---\ntitle: SHADE\n---\n\n# SHADE\n'
    expect(headingAsTitle(withFrontMatter)).toBe(withFrontMatter)
    expect(headingAsTitle('Intro first.\n\n# Later\n')).toBe('Intro first.\n\n# Later\n')
  })
})

describe('absoluteDocsLinks', () => {
  it('makes relative Markdown links absolute site paths, from the page\'s folder', () => {
    expect(absoluteDocsLinks('See [0017](0017-one-image-every-client.md).', 'decisions/index.md'))
      .toBe('See [0017](/decisions/0017-one-image-every-client).')
    expect(absoluteDocsLinks('[decisions](decisions/index.md) and [collections](./collections.md#tables)', 'architecture.md'))
      .toBe('[decisions](/decisions) and [collections](/collections#tables)')
    expect(absoluteDocsLinks('[home](../index.md)', 'decisions/0009-feature-folders.md')).toBe('[home](/)')
  })

  it('leaves absolute paths, other schemes, other files and links outside the docs alone', () => {
    const text = '[a](/roadmap) [b](https://example.com/x.md) [c](image.png) [d](../../README.md) [e](#top)'
    expect(absoluteDocsLinks(text, 'architecture.md')).toBe(text)
  })
})

describe('prepareDocsMarkdown', () => {
  it('does both', () => {
    expect(prepareDocsMarkdown('# Decisions\n\n| [0001](0001-a.md) |\n', 'decisions/index.md'))
      .toBe('---\ntitle: "Decisions"\ndescription: ""\n---\n\n| [0001](/decisions/0001-a) |\n')
  })
})
