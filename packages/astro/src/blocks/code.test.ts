import { experimental_AstroContainer as AstroContainer } from 'astro/container'
import { describe, expect, it } from 'vitest'
import { toBlockTree, toNodeTree, type RenderContext } from '@shadestack/core/blocks'
import { resolvePage } from '@shadestack/render'
import ShadeTree from '../tree/ShadeTree.astro'
import { blockCode } from './code'

/*
 * The old blocks on the new renderer (decision 0021): a page's node tree of blocks renders through `@shadestack/render`
 * with each block type a code component, so the canvas shows every page as the site does, marked node by node.
 */

const container = await AstroContainer.create()
const tree = toNodeTree([
  { id: 'hero', type: 'hero', props: { headline: 'Sky days', subheadline: 'Bikes & sails' } },
  { id: 'sec', type: 'section', props: { background: 'none', padding: 'md', width: 'normal' }, children: [
    { id: 'txt', type: 'rich-text', props: { content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Welcome aboard' }] }] } } }
  ] }
])
const render = { media: {}, links: {}, locale: 'en', preview: true, edit: true } as RenderContext

const page = async (edit: boolean) => {
  const blocks = blockCode(toBlockTree(tree), { ...render, preview: edit, edit })
  const result = resolvePage({ tree, codeComponents: blocks.codeComponents, locale: 'en', edit })
  expect(result.issues).toEqual([])
  return container.renderToString(ShadeTree, { props: { result, code: blocks.code, context: blocks.context } })
}

describe('the old blocks as code components (decision 0021)', () => {
  it('render every block with SHADE\'s block components, children included', async () => {
    const html = await page(false)
    expect(html).toContain('Sky days')
    expect(html).toContain('Bikes &amp; sails')
    expect(html).toMatch(/<section class="shade-section"[^>]*>[\s\S]*Welcome aboard[\s\S]*<\/section>/)
    expect(html).not.toContain('data-shade-node')
    expect(html).not.toContain('shade-code')
  })

  it('in edit mode mark each block as its node once: the top ones by the renderer, the ones inside by BlockRenderer', async () => {
    const html = await page(true)
    expect(html.match(/data-shade-node="hero"/g)).toHaveLength(1)
    expect(html.match(/data-shade-node="sec"/g)).toHaveLength(1)
    expect(html.match(/data-shade-node="txt"/g)).toHaveLength(1)
    expect(html).toMatch(/<shade-code data-shade-node="hero">/)
    expect(html).not.toContain('data-block-id')
  })

  it('names every block type SHADE\'s components know, and the blocks built from them', () => {
    const blocks = blockCode(toBlockTree(tree), { ...render, blockTemplates: { 'shop.banner': { type: 'hero', props: {} } } as unknown as RenderContext['blockTemplates'] })
    expect(blocks.codeComponents).toEqual(expect.arrayContaining(['hero', 'section', 'rich-text', 'shop.banner']))
    expect([...blocks.context.blocks.keys()].sort()).toEqual(['hero', 'sec', 'txt'])
  })
})
