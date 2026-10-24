import { displayValue, itemContext, mainHeadingBlock, resolveImage, resolveLink, type RenderContext } from '@shadestack/core/blocks'
import type { DataResult, ImageValue, ItemField, LinkValue, PublishedMedia, PublishedPage, PublishedSiteData } from '@shadestack/core/schema'
import type { RenderBlock } from './blocks'

/*
 * SHADE's content blocks as HTML, once for every framework (decision 0017). The framework packages render the tree and
 * the layout blocks (section, columns, column, grid) as elements, and put this HTML inside. The markup is the Astro
 * components' own (@shadestack/astro), element for element, so `blocks.css` styles both (frontend plan step 10;
 * `packages/astro/src/blocks/parity.test.ts` holds them to it). Everything from content is escaped; links are only
 * http(s), mailto, tel, relative paths and fragments.
 */

/**
 * What a block needs besides its props: the page's media and links, its language. `icon` gives a Lucide icon's
 * `<svg>` by name (`i-lucide-anchor`); without it the Features block leaves its icons out. SHADE's Astro components
 * inline them from `@iconify-json/lucide`, and a site can do the same (see the frameworks guide).
 */
export type HtmlContext = Pick<RenderContext, 'media' | 'links'> & {
  locale?: string
  icon?: (name: string) => string | null
  /** The items of the page's data blocks (List, Cards) by block id, as the site resolved them. */
  data?: Record<string, DataResult>
  /** The current page's path in each visible language, for the Language switcher. */
  alternates?: Record<string, string>
  /** The block holding the page's one `h1` (its first Hero); other Heroes use `h2`. Unset: every Hero is an `h1`. */
  headingBlockId?: string
}

/**
 * The context to render a page's blocks with: its media and links (the site's links under them), its language, and,
 * when the site resolved them, its data blocks' items (their media and links too) and the page's other languages.
 */
export function htmlContext(options: {
  page: Pick<PublishedPage, 'media' | 'links' | 'locale'> & { content?: PublishedPage['content'] }
  site: Pick<PublishedSiteData, 'links'>
  /** Media added since the page was read (the preview's). */
  media?: Record<string, PublishedMedia>
  data?: Record<string, DataResult>
  alternates?: Record<string, string>
  icon?: (name: string) => string | null
}): HtmlContext {
  const items = Object.values(options.data ?? {}).flatMap(result => result.items)
  return {
    media: Object.assign({}, options.page.media, options.media, ...items.map(item => item.media)),
    links: Object.assign({}, options.site.links, options.page.links, ...items.map(item => item.links)),
    locale: options.page.locale,
    // One h1 per page: its first Hero's (none: the site gives the page one of its own).
    ...(options.page.content ? { headingBlockId: mainHeadingBlock(options.page.content) ?? '' } : {}),
    ...(options.data ? { data: options.data } : {}),
    ...(options.alternates ? { alternates: options.alternates } : {}),
    ...(options.icon ? { icon: options.icon } : {})
  }
}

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

/** The Button part: a theme-styled link, or nothing without a label or a resolvable link. */
function button(label: unknown, value: unknown, style: 'primary' | 'secondary', context: HtmlContext): string {
  const text = typeof label === 'string' ? label : ''
  const resolved = resolveLink(value as LinkValue | null, { ...context, preview: false } as RenderContext)
  if (!text || !resolved) return ''
  return `<a${attrs({ class: `shade-button shade-button--${style}`, href: resolved.href, target: resolved.target, rel: resolved.rel })}>${escapeHtml(text)}</a>`
}

/** Rich text in its prose wrapper, as the RichTextContent part renders it. */
const prose = (document: unknown) => `<div class="shade-prose">${richTextToHtml(document)}</div>`

export interface ImageOptions {
  /** A class for the `<picture>`. */
  className?: string
  /** `sizes` of the sources, default `100vw`. */
  sizes?: string
  loading?: 'lazy' | 'eager'
  /** `cover` crops to the container around the focal point. */
  fit?: 'cover' | 'contain'
  /** The page's main image (a hero): loaded first. */
  priority?: boolean
  /** Older name for `priority`. */
  eager?: boolean
}

/**
 * A media item as the Image part renders it: a `<picture>` with an AVIF and a WebP source (every variant, `url widthw`)
 * and the original as the `<img>`, with its size and alt text; `fit: 'cover'` crops around the focal point.
 */
export function imageHtml(media: PublishedMedia | null, options: ImageOptions = {}): string {
  if (!media) return ''
  const sizes = options.sizes ?? '100vw'
  const priority = options.priority ?? options.eager ?? false
  const srcset = (format: 'avif' | 'webp') => media.variants
    .filter(variant => variant.format === format)
    .sort((a, b) => a.width - b.width)
    .map(variant => `${variant.url} ${variant.width}w`)
    .join(', ')
  const position = options.fit === 'cover' && media.focal ? `${Math.round(media.focal.x * 100)}% ${Math.round(media.focal.y * 100)}%` : null
  const source = (format: 'avif' | 'webp') => (srcset(format) ? `<source${attrs({ type: `image/${format}`, srcset: srcset(format), sizes })}>` : '')
  return `<picture${attrs({ class: ['shade-picture', options.className].filter(Boolean).join(' ') })}>${source('avif')}${source('webp')}<img${attrs({
    src: media.url,
    alt: media.alt,
    width: media.width,
    height: media.height,
    loading: priority ? 'eager' : options.loading ?? 'lazy',
    decoding: priority ? 'sync' : 'async',
    fetchpriority: priority ? 'high' : null,
    class: ['shade-image', options.fit && `shade-image--${options.fit}`].filter(Boolean).join(' '),
    style: position ? `object-position: ${position}` : null
  })}></picture>`
}

const image = (value: unknown, context: HtmlContext) => resolveImage(value as ImageValue | null, { ...context, preview: false } as RenderContext)
const filled = (value: unknown): value is string => typeof value === 'string' && value !== ''
const text = (value: unknown, tag: string, className: string) => (filled(value) ? `<${tag} class="${className}">${escapeHtml(value)}</${tag}>` : '')
const items = (value: unknown) => (Array.isArray(value) ? value : []) as Record<string, unknown>[]

/** A document's size as the Download block shows it: "2,4 MB", "830 kB". */
function fileSize(bytes: number, locale: string | undefined): string {
  const format = (locale ?? 'nl').startsWith('nl') ? 'nl-NL' : 'en-GB'
  return bytes >= 1024 * 1024
    ? `${new Intl.NumberFormat(format, { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} kB`
}

/** Plain text of a rich text node, for the FAQ's structured data. */
function plainText(node: { type?: string, text?: unknown, content?: unknown }): string {
  if (typeof node.text === 'string') return node.text
  if (!Array.isArray(node.content)) return ''
  return (node.content as { type?: string }[]).map(plainText).filter(Boolean).join(node.type === 'paragraph' ? '' : ' ')
}

/** A Lucide icon by name, through the site's `context.icon`, with the class the block gives it. */
function iconHtml(name: string, className: string, context: HtmlContext): string {
  const svg = context.icon?.(name)
  if (!svg) return ''
  return /^<svg\b[^>]*\bclass="/.test(svg)
    ? svg.replace(/^(<svg\b[^>]*\bclass=")([^"]*)"/, `$1$2 ${className}"`)
    : svg.replace(/^<svg\b/, `<svg class="shade-icon ${className}"`)
}

const DOWNLOAD_ICON = '<svg class="shade-download__icon" viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v6h6"></path><path d="M12 12v6"></path><path d="m9 15 3 3 3-3"></path></svg>'

/**
 * A content block as HTML, or null for blocks this does not render: layout blocks (the framework renders them as
 * elements, see `layoutElement`) and blocks that need data or scripts the site supplies itself (forms, data blocks,
 * personal blocks, search, the language switcher).
 */
export function blockHtml(block: Pick<RenderBlock, 'type' | 'variant' | 'props'> & { id?: string }, context: HtmlContext): string | null {
  const p = block.props
  const variant = block.variant
  switch (block.type) {
    case 'hero': {
      const media = image(p.image, context)
      const sizes = variant === 'split' ? '(min-width: 768px) 50vw, 100vw' : '100vw'
      const background = variant === 'background' ? imageHtml(media, { className: 'shade-hero__background', fit: 'cover', sizes, priority: true }) : ''
      const aside = variant !== 'background' && media ? `<div class="shade-hero__media">${imageHtml(media, { sizes, priority: true })}</div>` : ''
      const heading = context.headingBlockId !== undefined && context.headingBlockId !== block.id ? 'h2' : 'h1'
      return `<section${attrs({ 'class': 'shade-hero', 'data-variant': variant, 'data-image': media ? '' : null })}>${background}`
        + `<div class="shade-hero__inner"><div class="shade-hero__text">${text(p.eyebrow, 'p', 'shade-hero__eyebrow')}`
        + `<${heading} class="shade-hero__headline">${escapeHtml(p.headline)}</${heading}>${text(p.subheadline, 'p', 'shade-hero__subheadline')}`
        + `<div class="shade-hero__actions">${button(p.primaryLabel, p.primaryLink, 'primary', context)}${button(p.secondaryLabel, p.secondaryLink, 'secondary', context)}</div></div>`
        + `${aside}</div></section>`
    }
    case 'rich-text':
      return `<section${attrs({ 'class': 'shade-rich-text', 'data-variant': variant, 'data-width': p.width as string })}>${prose(p.content)}</section>`
    case 'cta':
      return `<section${attrs({ 'class': 'shade-cta', 'data-variant': variant })}><div class="shade-cta__inner"><div class="shade-cta__text">`
        + `<h2 class="shade-cta__headline">${escapeHtml(p.headline)}</h2>${text(p.body, 'p', 'shade-cta__body')}</div>`
        + `<div class="shade-cta__actions">${button(p.primaryLabel, p.primaryLink, 'primary', context)}${button(p.secondaryLabel, p.secondaryLink, 'secondary', context)}</div></div></section>`
    case 'features': {
      const header = filled(p.headline) || filled(p.intro)
        ? `<header class="shade-features__header">${text(p.headline, 'h2', 'shade-features__headline')}${text(p.intro, 'p', 'shade-features__intro')}</header>`
        : ''
      const list = items(p.items).map((item) => {
        const resolved = resolveLink(item.link as LinkValue | null, { ...context, preview: false } as RenderContext)
        const icon = filled(item.icon) ? iconHtml(item.icon, 'shade-features__icon', context) : ''
        const title = resolved ? `<a${attrs({ class: 'shade-features__link', href: resolved.href, target: resolved.target, rel: resolved.rel })}>${escapeHtml(item.title)}</a>` : escapeHtml(item.title)
        return `<li class="shade-features__item">${icon}<h3 class="shade-features__title">${title}</h3>${text(item.description, 'p', 'shade-features__description')}</li>`
      }).join('')
      return `<section${attrs({ 'class': 'shade-features', 'data-variant': variant, 'data-columns': p.columns as string })}>${header}<ul class="shade-features__list">${list}</ul></section>`
    }
    case 'faq': {
      const header = filled(p.headline) || filled(p.intro)
        ? `<header class="shade-faq__header">${text(p.headline, 'h2', 'shade-faq__headline')}${text(p.intro, 'p', 'shade-faq__intro')}</header>`
        : ''
      const answer = (value: unknown) => (typeof value === 'string' ? `<div class="shade-prose"><p>${escapeHtml(value)}</p></div>` : prose(value))
      const entries = variant === 'accordion'
        ? `<div class="shade-faq__items">${items(p.items).map(item => `<details class="shade-faq__item"><summary class="shade-faq__question">${escapeHtml(item.question)}</summary><div class="shade-faq__answer">${answer(item.answer)}</div></details>`).join('')}</div>`
        : `<dl class="shade-faq__items">${items(p.items).map(item => `<div class="shade-faq__item"><dt class="shade-faq__question">${escapeHtml(item.question)}</dt><dd class="shade-faq__answer">${answer(item.answer)}</dd></div>`).join('')}</dl>`
      const jsonLd = p.structuredData
        ? `<script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          'mainEntity': items(p.items).map(item => ({ '@type': 'Question', 'name': item.question, 'acceptedAnswer': { '@type': 'Answer', 'text': typeof item.answer === 'string' ? item.answer : plainText(item.answer as object) } }))
        }).replace(/</g, '\\u003c')}</script>`
        : ''
      return `<section${attrs({ 'class': 'shade-faq', 'data-variant': variant })}>${header}${entries}${jsonLd}</section>`
    }
    case 'download': {
      const file = image(p.file, context)
      if (!file) return ''
      const kind = file.mime === 'application/pdf' ? 'PDF' : (file.mime.split('/')[1] ?? file.mime).toUpperCase()
      return `<section${attrs({ 'class': 'shade-download shade-container', 'data-variant': variant })}><a${attrs({ class: 'shade-download__link', href: file.url, download: '', type: file.mime })}>${DOWNLOAD_ICON}`
        + `<span class="shade-download__text"><span class="shade-download__title">${escapeHtml(filled(p.title) ? p.title : p.label)}</span>${filled(p.description) ? `<span class="shade-download__description">${escapeHtml(p.description)}</span>` : ''}`
        + `<span class="shade-download__meta">${filled(p.title) ? `${escapeHtml(p.label)} · ` : ''}${kind}${file.size ? `, ${fileSize(file.size, context.locale)}` : ''}</span></span></a></section>`
    }
    case 'spacer':
      return `<div${attrs({ 'class': 'shade-spacer', 'data-variant': variant, 'data-size': p.size as string, 'aria-hidden': 'true' })}></div>`
    case 'cards':
      return cardsHtml(block, context)
    case 'language-switcher': {
      const alternates = context.alternates ?? {}
      const codes = Object.keys(alternates)
      if (codes.length < 2) return ''
      const name = filled(p.label) ? p.label : (context.locale ?? 'nl').toLowerCase().startsWith('nl') ? 'Taal' : 'Language'
      return `<nav${attrs({ 'class': 'shade-languages shade-container', 'data-variant': variant, 'aria-label': name })}>${text(p.label, 'span', 'shade-languages__label')}<ul>`
        + codes.map(code => `<li><a${attrs({ 'href': alternates[code], 'hreflang': code, 'lang': code, 'aria-current': code === context.locale ? 'page' : null })}>${escapeHtml(languageName(code))}</a></li>`).join('')
        + '</ul></nav>'
    }
    default:
      return null
  }
}

/** A language named in itself, capitalised: "Nederlands", "English". */
function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1)
  } catch {
    return code
  }
}

/** The Cards block: every item of its source as a card with the fields the editor chose, as the Astro component. */
function cardsHtml(block: Pick<RenderBlock, 'type' | 'variant' | 'props'> & { id?: string }, context: HtmlContext): string {
  const p = block.props
  const result = block.id ? context.data?.[block.id] : undefined
  const byName = new Map<string, ItemField>((result?.fields ?? []).map(field => [field.name, field]))
  const shown = items(p.show).map(entry => ({ name: String(entry.field), label: typeof entry.label === 'string' ? entry.label : '', field: byName.get(String(entry.field)) })).filter(entry => entry.field)
  const heading = shown.find(entry => !['image', 'richtext'].includes(entry.field!.kind))?.name
  const sizes = p.columns === '1' ? '100vw' : `(min-width: 1024px) ${Math.round(100 / Number(p.columns))}vw, (min-width: 640px) 50vw, 100vw`
  const label = (value: string) => (value ? `<span class="shade-cards__label">${escapeHtml(value)}</span>` : '')
  const cards = (result?.items ?? []).map((item) => {
    const local = itemContext({ ...context, preview: false } as RenderContext, item)
    const fields = shown.map(({ field, name, label: fieldLabel }) => {
      const value = item.data[name]
      if (field!.kind === 'image') return value ? imageHtml(resolveImage(value as ImageValue, local), { className: 'shade-cards__image', fit: 'cover', sizes }) : ''
      if (field!.kind === 'richtext') return value ? `<div class="shade-cards__text">${label(fieldLabel)}${prose(value)}</div>` : ''
      const shownText = displayValue(value, field, context.locale)
      if (shownText === null) return ''
      if (name === heading) return `<h3 class="shade-cards__heading">${label(fieldLabel)}${item.path ? `<a${attrs({ class: 'shade-cards__link', href: item.path })}>${escapeHtml(shownText)}</a>` : escapeHtml(shownText)}</h3>`
      return `<p${attrs({ 'class': 'shade-cards__field', 'data-field': name })}>${label(fieldLabel)}${escapeHtml(shownText)}</p>`
    })
    return `<li class="shade-cards__item">${fields.join('')}</li>`
  })
  const body = cards.length ? `<ul class="shade-cards__items" role="list">${cards.join('')}</ul>` : text(p.empty, 'p', 'shade-cards__empty')
  return `<div${attrs({ 'class': 'shade-cards shade-container', 'data-variant': block.variant, 'data-columns': p.columns as string })}>${body}</div>`
}

/** An element of a layout block, as `layoutElement` gives it. */
export interface LayoutElement {
  tag: string
  attrs: Record<string, string>
  /** HTML that goes first inside the element, in a `<div class="shade-section__background">` (a section's image). */
  background?: string
  /** An element between this one and the children (a section's width), or none: the children go straight in. */
  inner?: { tag: string, attrs: Record<string, string> }
  /** HTML instead of the children, when it has none to show (a List without items: its empty text). */
  html?: string
}

const defined = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values)
  .filter(([, value]) => value !== undefined && value !== null && value !== false)
  .map(([key, value]) => [key, String(value)]))

/** The element a layout block renders as; its children go inside (in `inner` when there is one). Null for other blocks. */
export function layoutElement(block: Pick<RenderBlock, 'type' | 'variant' | 'props'> & { id?: string }, context: HtmlContext): LayoutElement | null {
  const p = block.props
  switch (block.type) {
    case 'section':
      return {
        tag: 'section',
        attrs: defined({ 'class': 'shade-section', 'id': filled(p.anchor) ? p.anchor : undefined, 'data-background': p.background, 'data-padding': p.padding, 'data-width': p.width }),
        ...(p.background === 'image' ? { background: imageHtml(image(p.backgroundImage, context), { fit: 'cover', sizes: '100vw' }) } : {}),
        inner: { tag: 'div', attrs: { class: 'shade-section__inner' } }
      }
    case 'columns':
      return { tag: 'div', attrs: defined({ 'class': 'shade-columns', 'data-count': block.variant, 'data-gap': p.gap, 'data-align': p.verticalAlign, 'data-stack': p.stackBelow, 'data-reverse': p.reverseWhenStacked ? '' : undefined }) }
    case 'column':
      return { tag: 'div', attrs: { class: 'shade-column' } }
    case 'grid':
      return { tag: 'div', attrs: defined({ 'class': 'shade-grid', 'data-variant': block.variant, 'data-columns': p.columns, 'data-gap': p.gap }) }
    case 'list': {
      // Its children are `#item` blocks, one per item of its source (`prepareBlocks` with `data`).
      const count = block.id ? context.data?.[block.id]?.items.length ?? 0 : 0
      return {
        tag: 'div',
        attrs: defined({ 'class': 'shade-list shade-container', 'data-variant': block.variant, 'data-columns': p.columns }),
        ...(count ? { inner: { tag: 'ul', attrs: { class: 'shade-list__items', role: 'list' } } } : { html: text(p.empty, 'p', 'shade-list__empty') })
      }
    }
    case '#item':
      return { tag: 'li', attrs: { class: 'shade-list__item' } }
    default:
      return null
  }
}

/** An Iconify icon set, as `@iconify-json/<set>` exports it (`icons`). */
export interface IconSet {
  icons: Record<string, { body: string, width?: number, height?: number }>
  aliases?: Record<string, { parent: string }>
  width?: number
  height?: number
}

/**
 * `context.icon` from an icon set the site installs: `iconsFrom((await import('@iconify-json/lucide')).icons)`. The
 * same `<svg>` as SHADE's Astro Icon part: inline, decorative, 1em; `i-lucide-<name>` or a bare name, aliases followed.
 */
export function iconsFrom(set: IconSet): (name: string) => string | null {
  return (name) => {
    const key = name.replace(/^i-lucide-/, '')
    const icon = set.icons[key] ?? set.icons[set.aliases?.[key]?.parent ?? '']
    if (!icon) return null
    const width = icon.width ?? set.width ?? 24
    const height = icon.height ?? set.height ?? 24
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="1em" height="1em" class="shade-icon" aria-hidden="true">${icon.body}</svg>`
  }
}
