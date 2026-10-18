import { escapeAttribute, escapeText } from '../html'
import { tokenize } from '../tokenize'

/*
 * HTML in one form, so the conformance suite compares what a page is and not how a framework writes it: comments
 * (frameworks' hydration markers), script elements (an island's data, a framework's own scripts) and React's image
 * preload hints left out, attributes sorted, a boolean attribute written bare (`disabled=""` is `disabled`),
 * character references decoded and written again one way, void elements without a closing slash, and whitespace
 * between tags dropped. Text and attribute values are otherwise kept exactly, so a difference in what a visitor sees
 * still fails.
 */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])

/** Attributes a framework adds of its own, not part of the page (Astro's scoping, Svelte's hydration). */
const FRAMEWORK_ATTRIBUTE = /^(data-astro-|data-svelte-|data-v-|data-reactroot$)/

export function normalizeHtml(html: string): string {
  let out = ''
  let skipping = 0
  for (const token of tokenize(html)) {
    if (token.type === 'start' && token.name === 'script') {
      skipping++
      continue
    }
    if (token.type === 'end' && token.name === 'script') {
      skipping = Math.max(0, skipping - 1)
      continue
    }
    if (skipping) continue
    if (token.type === 'text') {
      if (token.text.trim()) out += escapeText(token.text)
      continue
    }
    if (token.type === 'end') {
      if (!VOID.has(token.name)) out += `</${token.name}>`
      continue
    }
    // React's own resource hints for the page's images (`<link rel="preload" as="image">`): the framework's, not the page's.
    if (token.name === 'link' && token.attributes.some(([name, value]) => name === 'rel' && value === 'preload')) continue
    const attributes = token.attributes
      .filter(([name]) => !FRAMEWORK_ATTRIBUTE.test(name))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, value]) => (value === '' ? ` ${name}` : ` ${name}="${escapeAttribute(value)}"`))
      .join('')
    out += `<${token.name}${attributes}>`
  }
  return out
}
