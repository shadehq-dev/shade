import { createElement, Fragment, type ComponentType, type CSSProperties, type ReactNode } from 'react'
import {
  blockHtml,
  htmlContext,
  layoutElement,
  prepareBlocks,
  type BlockNode,
  type DataResult,
  type HtmlContext,
  type PublishedMedia,
  type PublishedPage,
  type PublishedSiteData,
  type RenderBlock
} from '@shadestack/client'

/** What a site's own component for a block type receives. `children` are its rendered child blocks. */
export interface ShadeBlockProps {
  block: RenderBlock
  context: HtmlContext
  children?: ReactNode
}

/** A site's own components by block type, replacing SHADE's default rendering for those types. */
export type ShadeComponents = Partial<Record<string, ComponentType<ShadeBlockProps>>>

export interface ShadeBlocksProps {
  page: Pick<PublishedPage, 'content' | 'media' | 'links' | 'locale'>
  site: Pick<PublishedSiteData, 'links' | 'blockTemplates'>
  /** The blocks to render instead of the page's (the preview's unsaved content). */
  blocks?: BlockNode[]
  /** Media added since the page was read (the preview's). */
  media?: Record<string, PublishedMedia>
  /** True on the preview route: blocks are marked for SHADE's visual editor. */
  preview?: boolean
  /** The items of the page's data blocks (List, Cards) by block id, as the site resolved them. */
  data?: Record<string, DataResult>
  /** The page's path in each visible language, for the Language switcher. */
  alternates?: Record<string, string>
  /** Lucide icons for the Features block: `iconsFrom(icons)` with `icons` from `@iconify-json/lucide`. */
  icon?: (name: string) => string | null
  components?: ShadeComponents
}

/** `style="a-b:c;…"` as React's style object. */
function styleObject(style: string): CSSProperties {
  const out: Record<string, string> = {}
  for (const declaration of style.split(';')) {
    const at = declaration.indexOf(':')
    if (at < 1) continue
    out[declaration.slice(0, at).trim().replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())] = declaration.slice(at + 1).trim()
  }
  return out as CSSProperties
}

/** HTML attributes as React props. */
function reactProps(attrs: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(attrs)) {
    if (name === 'class') out.className = value
    else if (name === 'style') out.style = styleObject(value)
    else out[name] = value
  }
  return out
}

const wrapper = (block: RenderBlock): Record<string, unknown> | null =>
  block.selectId ? { 'data-block-id': block.selectId, 'data-block-type': block.type, 'style': { display: 'contents' } } : null

function renderBlock(block: RenderBlock, context: HtmlContext, components: ShadeComponents | undefined): ReactNode {
  const children = block.children.map(child => renderBlock(child, context, components))
  const Own = components?.[block.type]
  let content: ReactNode
  if (Own) {
    content = createElement(Own, { block, context }, ...children)
  } else if (block.type === '#template') {
    content = createElement(Fragment, null, ...children)
  } else {
    const layout = layoutElement(block, context)
    if (layout) {
      // A section's image goes first, its children in its inner element (the markup of SHADE's Astro components).
      const background = layout.background ? createElement('div', { className: 'shade-section__background', dangerouslySetInnerHTML: { __html: layout.background } }) : null
      const inner = layout.inner ? [createElement(layout.inner.tag, reactProps(layout.inner.attrs), ...children)] : children
      content = layout.html !== undefined
        ? createElement(layout.tag, { ...reactProps(layout.attrs), dangerouslySetInnerHTML: { __html: layout.html } })
        : createElement(layout.tag, reactProps(layout.attrs), background, ...inner)
    } else {
      const html = blockHtml(block, context)
      if (html === null) return null
      // One element: in the preview it also carries the editor's mark.
      return createElement('div', { key: block.id, className: 'shade-block', ...wrapper(block), dangerouslySetInnerHTML: { __html: html } })
    }
  }
  const marked = wrapper(block)
  return marked ? createElement('div', { key: block.id, ...marked }, content) : createElement(Fragment, { key: block.id }, content)
}

/**
 * A page's blocks (decision 0017): SHADE's content blocks as HTML (style them with `@shadestack/client/blocks.css`), the
 * layout blocks as elements, blocks built from existing blocks as their template, and a site's own `components` for
 * any type it wants to render itself. Blocks that need data SHADE's Astro site resolves itself (forms, data blocks,
 * personal blocks, search) render nothing unless the site gives a component for them. Works as a server component.
 */
export function ShadeBlocks({ page, site, blocks, media, preview, data, alternates, icon, components }: ShadeBlocksProps): ReactNode {
  const context: HtmlContext = htmlContext({ page: { ...page, content: blocks ?? page.content }, site, media, data, alternates, icon })
  const prepared = prepareBlocks(blocks ?? page.content, { templates: site.blockTemplates, preview, data })
  return createElement(Fragment, null, ...prepared.map(block => renderBlock(block, context, components)))
}
