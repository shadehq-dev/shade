import { describe, expect, it } from 'vitest'
import type { TreeNode } from '@shadestack/tree'
import { headData } from '../src/head.ts'
import { pageSources, sourceKey } from '../src/sources.ts'
import { bound, ex, lit, tree } from '../src/test-helpers.ts'
import { isScriptJson } from '../src/names.ts'
import { scriptJson } from '../src/page.ts'

describe('headData (decision 0017)', () => {
  it('gives the title, description, canonical, hreflang and Open Graph', () => {
    expect(headData({
      title: '  Over   ons\n',
      description: 'Wie we zijn',
      canonical: 'https://example.org/over-ons',
      alternates: { nl: 'https://example.org/over-ons', en: 'https://example.org/en/about-us' },
      defaultLanguage: 'nl',
      language: 'nl',
      siteName: 'Voorbeeld',
      image: { url: 'https://admin.example.org/a.jpg', alt: 'De voorbeeld', width: 1200, height: 630 }
    })).toEqual({
      title: 'Over ons',
      language: 'nl',
      meta: [
        { name: 'description', content: 'Wie we zijn' },
        { property: 'og:title', content: 'Over ons' },
        { property: 'og:type', content: 'website' },
        { property: 'og:description', content: 'Wie we zijn' },
        { property: 'og:url', content: 'https://example.org/over-ons' },
        { property: 'og:site_name', content: 'Voorbeeld' },
        { property: 'og:locale', content: 'nl' },
        { property: 'og:image', content: 'https://admin.example.org/a.jpg' },
        { property: 'og:image:alt', content: 'De voorbeeld' },
        { property: 'og:image:width', content: '1200' },
        { property: 'og:image:height', content: '630' },
        { name: 'twitter:card', content: 'summary_large_image' }
      ],
      links: [
        { rel: 'canonical', href: 'https://example.org/over-ons' },
        { rel: 'alternate', hreflang: 'nl', href: 'https://example.org/over-ons' },
        { rel: 'alternate', hreflang: 'en', href: 'https://example.org/en/about-us' },
        { rel: 'alternate', hreflang: 'x-default', href: 'https://example.org/over-ons' }
      ],
      issues: []
    })
  })

  it('leaves out addresses that are not absolute http(s) ones, and languages that are not codes', () => {
    const head = headData({ title: 'x', canonical: 'javascript:alert(1)', alternates: { 'en': '/en/x', 'x"y': 'https://example.com' }, image: { url: 'http://admin.example/a.jpg' }, noindex: true })
    expect(head.links).toEqual([])
    expect(head.meta).toContainEqual({ name: 'robots', content: 'noindex' })
    expect(head.meta.some(meta => meta.property === 'og:image')).toBe(false)
    expect(head.issues).toEqual(['The canonical address is not an absolute http(s) address', 'The address in en is not an absolute http(s) address', 'The language x"y is not a language code', 'The image is not an https address'])
  })
})

describe('pageSources and scriptJson', () => {
  it('lists every source the tree and its components name, once', () => {
    const posts = { source: 'collection:posts', parameters: { limit: 3, order: 'newest' } }
    const nodes = [
      { id: 'e', type: 'each', source: lit(posts), item: 'post', key: ex('post.id'), children: [] },
      { id: 'e2', type: 'each', source: lit({ source: 'collection:posts', parameters: { order: 'newest', limit: 3 } }), item: 'post', key: ex('post.id'), children: [] },
      { id: 'e3', type: 'each', source: bound('entry.list'), item: 'post', key: ex('post.id'), children: [] },
      { id: 'c', type: 'component', component: 'feed', props: { feed: lit({ source: 'shop.products' }) } }
    ] as TreeNode[]
    const feed = { interface: { props: { feed: { type: 'source' as const } }, slots: {} }, tree: tree(), defaults: { feed: { source: 'collection:news' } } }
    expect(pageSources(tree(...nodes), { feed }).map(sourceKey).sort()).toEqual([sourceKey(posts), sourceKey({ source: 'shop.products' }), sourceKey({ source: 'collection:news' })].sort())
  })

  it('writes JSON that can\'t end the script element it stands in', () => {
    const SEPARATOR = String.fromCharCode(0x2028)
    const text = `</script><script>alert(1)</script><!-- ${SEPARATOR}`
    const json = scriptJson({ text })
    expect(json).not.toMatch(/[<>&]/)
    expect(json).not.toContain(SEPARATOR)
    expect(JSON.parse(json)).toEqual({ text })
    expect(isScriptJson(json)).toBe(true)
  })

  it('tells the JSON-LD writers which texts they may write as they are', () => {
    for (const text of ['{"a":"</script>"}', '{"a":">"}', '{"a":"&amp;"}', '<!--']) expect(isScriptJson(text)).toBe(false)
    expect(isScriptJson(42)).toBe(false)
    expect(isScriptJson(scriptJson({ '@type': 'Thing', 'name': 'Voorbeeld & co <b>' }))).toBe(true)
  })
})
