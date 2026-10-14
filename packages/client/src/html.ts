import { resolveImage, resolveLink, type RenderContext } from '@shadecms/shade/blocks'
import type { ImageValue, LinkValue, PublicMedia } from '@shadecms/shade/schema'
import type { RenderBlock } from './blocks'

/*
 * SHADE's content blocks as HTML, once for every framework (decision 0042). The framework packages render the tree and
 * the layout blocks (section, columns, column, grid) as elements, and put this HTML inside. Styling: `blocks.css` with
 * the theme's CSS variables. Everything from content is escaped; links are only http(s), mailto, tel, relative paths
 * and fragments.
 */

/** What a block needs besides its props: the page's media and links, its language. */
export type HtmlContext = Pick<RenderContext, 'media' | 'links'> & { locale?: string }

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }

/** Text for HTML content or attribute values. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, character => ESCAPES[character]!)
}

const attrs = (values: Record<string, string | number | null | undefined | false>) =>
  Object.entries(values).filter(([, value]) => value !== null && value !== undefined && value !== false).map(([name, value]) => ` ${name}="${escapeHtml(value)}"`).join('')

/** Safe href or null: http(s), mailto, tel, relative paths and fragments only. */
export function safeHref(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const href = value.trim()
  return /^(https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(href) ? href : null
}

type Mark = { type: string, attrs?: Record<string, unknown> }
type Node = { type: string, text?: string, attrs?: Record<string, unknown>, marks?: Mark[], content?: Node[] }

function nodesToHtml(nodes: readonly Node[]): string {
  return nodes.map((node) => {
    const inner = () => nodesToHtml(node.content ?? [])
    switch (node.type) {
      case 'paragraph': return `<p>${inner()}</p>`
      case 'heading': {
        const level = Math.min(4, Math.max(2, Number(node.attrs?.level) || 2))
        return `<h${level}>${inner()}</h${level}>`
      }
      case 'bulletList': return `<ul>${inner()}</ul>`
      case 'orderedList': return `<ol>${inner()}</ol>`
      case 'listItem': return `<li>${inner()}</li>`
      case 'blockquote': return `<blockquote>${inner()}</blockquote>`
      case 'hardBreak': return '<br>'
      case 'text': {
        // Marks wrap the text from the inside out, in the order the editor stored them.
        let out = escapeHtml(node.text)
        for (const mark of node.marks ?? []) {
          if (mark.type === 'bold') out = `<strong>${out}</strong>`
          else if (mark.type === 'italic') out = `<em>${out}</em>`
          else if (mark.type === 'underline') out = `<u>${out}</u>`
          else if (mark.type === 'code') out = `<code>${out}</code>`
          else if (mark.type === 'link') {
            const href = safeHref(mark.attrs?.href)
            if (href) out = mark.attrs?.target === '_blank' ? `<a${attrs({ href, target: '_blank', rel: 'noopener noreferrer' })}>${out}</a>` : `<a${attrs({ href })}>${out}</a>`
          }
        }
        return out
      }
      default: return ''
    }
  }).join('')
}

/** Rich text (the editor's document JSON) as HTML: the same nodes and marks SHADE's own site renders, nothing else. */
export function richTextToHtml(document: unknown): string {
  const content = (document as { content?: Node[] } | null)?.content
  return Array.isArray(content) ? nodesToHtml(content) : ''
}

function link(value: unknown, label: unknown, className: string, context: HtmlContext): string {
  const text = typeof label === 'string' ? label.trim() : ''
  if (!text) return ''
  const resolved = resolveLink(value as LinkValue | null, { ...context, preview: false } as RenderContext)
  if (!resolved) return `<span class="${className}">${escapeHtml(text)}</span>`
  return `<a${attrs({ class: className, href: resolved.href, target: resolved.target, rel: resolved.rel })}>${escapeHtml(text)}</a>`
}

/** An image with its responsive variants (`srcset`), lazy unless `eager`. */
export function imageHtml(media: PublicMedia | null, options: { className?: string, sizes?: string, eager?: boolean } = {}): string {
  if (!media) return ''
  const sources = media.variants.filter(variant => variant.format !== 'avif')
  const srcset = sources.map(variant => `${variant.url} ${variant.width}w`).join(', ')
  return `<img${attrs({
    class: options.className,
    src: media.url,
    srcset: srcset || null,
    sizes: srcset ? options.sizes ?? '100vw' : null,
    alt: media.alt,
    width: media.width,
    height: media.height,
    loading: options.eager ? null : 'lazy',
    decoding: 'async'
  })}>`
}

const image = (value: unknown, context: HtmlContext) => resolveImage(value as ImageValue | null, { ...context, preview: false } as RenderContext)
const text = (value: unknown, tag: string, className: string) => (typeof value === 'string' && value.trim() ? `<${tag} class="${className}">${escapeHtml(value)}</${tag}>` : '')

/**
 * A content block as HTML, or null for blocks this does not render: layout blocks (the framework renders them as
 * elements, see `layoutElement`) and blocks that need data the site resolves itself (forms, data blocks, personal
 * blocks, search, the language switcher).
 */
export function blockHtml(block: Pick<RenderBlock, 'type' | 'variant' | 'props'>, context: HtmlContext): string | null {
  const p = block.props
  const variant = escapeHtml(block.variant ?? '')
  switch (block.type) {
    case 'hero': {
      const buttons = link(p.primaryLink, p.primaryLabel, 'shade-button shade-button--primary', context) + link(p.secondaryLink, p.secondaryLabel, 'shade-button', context)
      return `<section class="shade-hero" data-variant="${variant}"><div class="shade-hero__text">${text(p.eyebrow, 'p', 'shade-hero__eyebrow')}`
        + `<h1 class="shade-hero__headline">${escapeHtml(p.headline)}</h1>${text(p.subheadline, 'p', 'shade-hero__subheadline')}`
        + `${buttons ? `<div class="shade-buttons">${buttons}</div>` : ''}</div>${imageHtml(image(p.image, context), { className: 'shade-hero__image', eager: true })}</section>`
    }
    case 'rich-text':
      return `<section class="shade-rich-text" data-variant="${variant}" data-width="${escapeHtml(p.width)}">${richTextToHtml(p.content)}</section>`
    case 'cta': {
      const buttons = link(p.primaryLink, p.primaryLabel, 'shade-button shade-button--primary', context) + link(p.secondaryLink, p.secondaryLabel, 'shade-button', context)
      return `<section class="shade-cta" data-variant="${variant}"><div class="shade-cta__text"><h2 class="shade-cta__headline">${escapeHtml(p.headline)}</h2>${text(p.body, 'p', 'shade-cta__body')}</div>`
        + `${buttons ? `<div class="shade-buttons">${buttons}</div>` : ''}</section>`
    }
    case 'features': {
      const items = (Array.isArray(p.items) ? p.items : []) as Record<string, unknown>[]
      return `<section class="shade-features" data-variant="${variant}">${text(p.headline, 'h2', 'shade-features__headline')}${text(p.intro, 'p', 'shade-features__intro')}`
        + `<ul class="shade-features__items" data-columns="${escapeHtml(p.columns)}">${items.map(item => `<li class="shade-features__item"><h3 class="shade-features__title">${link(item.link, item.title, 'shade-features__link', context) || escapeHtml(item.title)}</h3>${text(item.description, 'p', 'shade-features__text')}</li>`).join('')}</ul></section>`
    }
    case 'faq': {
      const items = (Array.isArray(p.items) ? p.items : []) as Record<string, unknown>[]
      const answer = (item: Record<string, unknown>) => `<div class="shade-faq__answer">${typeof item.answer === 'string' ? `<p>${escapeHtml(item.answer)}</p>` : richTextToHtml(item.answer)}</div>`
      const entries = block.variant === 'accordion'
        ? items.map(item => `<details class="shade-faq__item"><summary class="shade-faq__question">${escapeHtml(item.question)}</summary>${answer(item)}</details>`)
        : items.map(item => `<div class="shade-faq__item"><h3 class="shade-faq__question">${escapeHtml(item.question)}</h3>${answer(item)}</div>`)
      return `<section class="shade-faq" data-variant="${variant}">${text(p.headline, 'h2', 'shade-faq__headline')}${text(p.intro, 'p', 'shade-faq__intro')}<div class="shade-faq__items">${entries.join('')}</div></section>`
    }
    case 'download': {
      const file = image(p.file, context)
      if (!file) return ''
      const label = typeof p.label === 'string' && p.label.trim() ? p.label : (typeof p.title === 'string' && p.title.trim() ? p.title : 'Download')
      return `<div class="shade-download" data-variant="${variant}">${text(p.title, 'h3', 'shade-download__title')}${text(p.description, 'p', 'shade-download__description')}`
        + `<a${attrs({ class: 'shade-button', href: file.url, download: '' })}>${escapeHtml(label)}</a></div>`
    }
    case 'spacer':
      return `<div class="shade-spacer" data-size="${escapeHtml(p.size)}" aria-hidden="true"></div>`
    default:
      return null
  }
}

/** The element a layout block renders as; its children go inside. Null for other blocks. */
export function layoutElement(block: Pick<RenderBlock, 'type' | 'variant' | 'props'>, context: HtmlContext): { tag: string, attrs: Record<string, string> } | null {
  const p = block.props
  switch (block.type) {
    case 'section': {
      const background = image(p.backgroundImage, context)
      return {
        tag: 'section',
        attrs: {
          'class': 'shade-section',
          'data-background': String(p.background ?? 'none'),
          'data-padding': String(p.padding ?? 'md'),
          'data-width': String(p.width ?? 'container'),
          ...(typeof p.anchor === 'string' && p.anchor ? { id: p.anchor } : {}),
          ...(p.background === 'image' && background ? { style: `background-image:url("${background.url.replace(/["\\)]/g, '')}")` } : {})
        }
      }
    }
    case 'columns':
      return { tag: 'div', attrs: { 'class': 'shade-columns', 'data-columns': String(block.variant ?? '2'), 'data-gap': String(p.gap ?? 'md'), 'data-align': String(p.verticalAlign ?? 'start'), 'data-stack': String(p.stackBelow ?? 'md'), ...(p.reverseWhenStacked ? { 'data-reverse': '' } : {}) } }
    case 'column':
      return { tag: 'div', attrs: { class: 'shade-column' } }
    case 'grid':
      return { tag: 'div', attrs: { 'class': 'shade-grid', 'data-columns': String(p.columns ?? '3'), 'data-gap': String(p.gap ?? 'md') } }
    default:
      return null
  }
}
