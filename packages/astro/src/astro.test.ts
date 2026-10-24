import { describe, expect, it } from 'vitest'
import type { PublishedPage, PublishedSiteData } from '@shadestack/core/schema'
import { renderContext } from './index'
import { shade } from './integration'

describe('@shadestack/astro (decision 0017)', () => {
  it('is one integration for SHADE: environment, plugin blocks, media, search and Content-Security-Policy, each optional', () => {
    expect(shade().map(integration => integration.name)).toEqual(['shade', 'shade-plugin-sites', 'shade-static-media', 'shade-search-index', 'shade-content-security'])
    expect(shade({ plugins: false, media: false, search: false, contentSecurity: false }).map(integration => integration.name)).toEqual(['shade'])
  })

  it('gives BlockRenderer the page’s media, the links of page and site, and the site’s templates', () => {
    const page = { id: 'p1', locale: 'en', media: { m1: { id: 'm1' } }, links: { a: '/en/about' }, alternates: { nl: '/over' }, content: [{ id: 's1', type: 'section', props: {}, children: [{ id: 'h1', type: 'hero', props: {} }] }, { id: 'h2', type: 'hero', props: {} }] } as unknown as PublishedPage
    const site = { links: { b: '/en/contact' }, visitorAccounts: true, blockTemplates: { 'shop.offer': [] }, settings: { languages: { default: 'nl' } } } as unknown as PublishedSiteData
    expect(renderContext(page, site, { preview: true })).toMatchObject({
      preview: true,
      pageId: 'p1',
      locale: 'en',
      media: { m1: { id: 'm1' } },
      links: { a: '/en/about', b: '/en/contact' },
      blockTemplates: { 'shop.offer': [] },
      accountPath: '/en/account',
      // The page's first Hero holds its h1, also inside a section.
      headingBlockId: 'h1'
    })
  })
})
