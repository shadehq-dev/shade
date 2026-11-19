import { createHash } from 'node:crypto'
import { experimental_AstroContainer as AstroContainer } from 'astro/container'
import { describe, expect, it } from 'vitest'
import { sitePolicy, styleAttributeHashes } from '../../src/integrations/content-security.ts'
import Image from '../../src/site/Image.astro'

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`
const container = await AstroContainer.create()
const id = '00000000-0000-4000-8000-000000000001'
const media = { [id]: { id, url: 'https://admin.example/uploads/a.jpg', mime: 'image/jpeg', width: 800, height: 600, alt: 'A bike shop', focal: { x: 0.5, y: 0.25 }, variants: [] } }
const options = { accountApiUrl: 'https://admin.example/' }

describe('Image', () => {
  it('crops to its focal point with a style attribute the page\'s policy allows by its hash', async () => {
    const html = await container.renderToString(Image, { props: { image: { mediaId: id }, context: { media }, fit: 'cover' } })
    expect(html).toContain('style="object-position: 50% 25%"')
    expect(styleAttributeHashes(html)).toEqual([sha('object-position: 50% 25%')])
    expect(sitePolicy(html, options)).toContain(`style-src 'self' 'unsafe-hashes' ${sha('object-position: 50% 25%')};`)
  })

  it('writes no style attribute without cover, so the page keeps the strict policy', async () => {
    const html = await container.renderToString(Image, { props: { image: { mediaId: id }, context: { media } } })
    expect(html).not.toContain('style=')
    expect(sitePolicy(html, options)).toContain('style-src \'self\';')
  })
})
