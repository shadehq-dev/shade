import { describe, expect, it } from 'vitest'
import type { PublicPage, PublicSiteData } from '@shadecms/shade/schema'
import { renderContext } from './index'
import { shade } from './integration'

describe('@shadecms/astro (decision 0042)', () => {
  it('is one integration for SHADE: environment, plugin blocks, media, search and Content-Security-Policy, each optional', () => {
    expect(shade().map(integration => integration.name)).toEqual(['shade', 'shade-plugin-sites', 'shade-static-media', 'shade-search-index', 'shade-content-security'])
    expect(shade({ plugins: false, media: false, search: false, contentSecurity: false }).map(integration => integration.name)).toEqual(['shade'])
  })

  it('gives BlockRenderer the page’s media, the links of page and site, and the site’s templates', () => {
    const page = { id: 'p1', locale: 'en', media: { m1: { id: 'm1' } }, links: { a: '/en/about' }, alternates: { nl: '/over' } } as unknown as PublicPage
    const site = { links: { b: '/en/contact' }, visitorAccounts: true, blockTemplates: { 'shop.offer': [] }, settings: { languages: { default: 'nl' } } } as unknown as PublicSiteData
    expect(renderContext(page, site, { preview: true })).toMatchObject({
      preview: true,
      pageId: 'p1',
      locale: 'en',
      media: { m1: { id: 'm1' } },
      links: { a: '/en/about', b: '/en/contact' },
      blockTemplates: { 'shop.offer': [] },
      accountPath: '/en/account'
    })
  })
})
