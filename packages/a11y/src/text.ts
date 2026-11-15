import { exclusive, MAYBE, NO, presence, YES, type Presence } from './branches.ts'
import type { Known, RenderedElement, RenderedNode, RenderedPage } from './render.ts'

/*
 * Texts per language (decision 0005) and accessible names. A language's page shows a text in that language, or the
 * default language's when it has none. A bound text the checker can't resolve is taken to show something: the
 * checker can't know what an entry holds, and the renderer escapes it whatever it is.
 */

/** A language a page is checked in: its code, and the default language it falls back to. `code` null: any text. */
export interface Language {
  code: string | null
  fallback: string | null
}

/** The languages to check in: the site's, or one pass that takes any language's text when none are given. */
export function languagesOf(languages: { default: string, others?: readonly string[] | undefined } | undefined): Language[] {
  if (!languages) return [{ code: null, fallback: null }]
  return [languages.default, ...(languages.others ?? []).filter(code => code !== languages.default)].map(code => ({ code, fallback: languages.default }))
}

/** Text per language as stored (`{ nl, en }`), read by own key only. */
const isTranslated = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a known value shows in `language`: '' for nothing, null when it can't be known. */
export function textIn(value: Known, language: Language): string | null {
  if (!value.known) return null
  const v = value.value
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (!isTranslated(v)) return null
  const own = (code: string | null) => code !== null && Object.hasOwn(v, code) && typeof v[code] === 'string' ? v[code] as string : undefined
  if (language.code === null) return Object.values(v).find(item => typeof item === 'string' && item.trim() !== '') as string | undefined ?? ''
  return own(language.code) ?? own(language.fallback) ?? ''
}

/** Whether a known value has its own text in `language` (not the default language's). */
export function hasOwnText(value: Known, language: Language): boolean {
  if (!value.known || language.code === null) return true
  const v = value.value
  if (!isTranslated(v)) return true
  return Object.hasOwn(v, language.code) && typeof v[language.code] === 'string'
}

/** An attribute's text in `language`: null when it can't be known, undefined when the element doesn't have it. */
export function attributeText(element: RenderedElement, name: string, language: Language): string | null | undefined {
  const value = element.attributes.get(name)
  if (!value) return undefined
  return textIn(value, language)
}

/** Whether an attribute is set to a text with something in it (or to a value the checker can't know). */
export function hasText(element: RenderedElement, name: string, language: Language): boolean {
  const text = attributeText(element, name, language)
  return text === null || (text !== undefined && text.trim() !== '')
}

/** A literal string attribute (`type`, `id`, `for`), or undefined. */
export function literal(element: RenderedElement, name: string): string | undefined {
  const value = element.attributes.get(name)
  return value?.known && typeof value.value === 'string' ? value.value : undefined
}

export const isHidden = (element: RenderedElement): boolean => literal(element, 'aria-hidden') === 'true'

/** The ids an `aria-labelledby` (or any id-list attribute) names. */
export const idList = (element: RenderedElement, name: string): string[] => (literal(element, name) ?? '').split(/\s+/).filter(Boolean)

const CONTROLS = new Set(['input', 'select', 'textarea'])

/**
 * Whether a list's content gives a name in `language` (accessible name from content): a text, an image's alt text, an
 * element's `aria-label`; not what is hidden (`aria-hidden`) and not form controls. Through every branch.
 */
export function contentName(list: readonly RenderedNode[], language: Language): Presence {
  // Remembered per list and language: many elements may name one (aria-labelledby), and names nest.
  const key = language.code ?? ''
  let byLanguage = names.get(list)
  if (!byLanguage) {
    byLanguage = new Map()
    names.set(list, byLanguage)
  }
  const known = byLanguage.get(key)
  if (known !== undefined) return known
  const found = presence(list, (node) => {
    if (node.kind === 'opaque') return YES
    if (node.kind === 'text') {
      const text = textIn(node.value, language)
      return text === null || text.trim() !== '' ? YES : NO
    }
    if (node.synthetic) return contentName(node.children, language)
    if (isHidden(node)) return NO
    if (node.tag === 'img') return hasText(node, 'alt', language) ? YES : NO
    if (CONTROLS.has(node.tag)) return NO
    if (hasText(node, 'aria-label', language)) return YES
    return contentName(node.children, language)
  })
  byLanguage.set(key, found)
  return found
}

const names = new WeakMap<readonly RenderedNode[], Map<string, Presence>>()

/** The most ids one `aria-labelledby` is read for (HTML allows a list; a real one names one to three). */
const MAX_LABELLED_BY = 16

/** How many elements with one id `referenced` looks at before it takes the first. */
const MAX_TARGETS = 256

/**
 * The element an id reference finds, as `getElementById` does: the first with that id that can be on the page with
 * `from`, or undefined when none can (one in a branch that never shows with it doesn't name it). At most
 * `MAX_TARGETS` are compared; only when there are more is the first taken, so thousands of references to one id stay
 * linear.
 */
export function referenced(page: RenderedPage, id: string, from: RenderedElement): RenderedElement | undefined {
  const targets = page.ids.get(id)
  if (!targets?.length) return undefined
  const limit = Math.min(targets.length, MAX_TARGETS)
  for (let at = 0; at < limit; at++) {
    const target = targets[at]!
    if (target === from || !exclusive(from.choices, target.choices)) return target
  }
  return targets.length > MAX_TARGETS ? targets[0] : undefined
}

/**
 * The accessible name of an element in `language`, as far as the tree shows it: `aria-labelledby` (the element each
 * id finds, by its label or content), `aria-label`, its content (when `fromContent`: links, buttons, headings), and
 * `title` last. It stops at the first that gives a name in every branch.
 */
export function elementName(element: RenderedElement, page: RenderedPage, language: Language, fromContent: boolean): Presence {
  let best: Presence = NO
  for (const id of idList(element, 'aria-labelledby').slice(0, MAX_LABELLED_BY)) {
    const target = referenced(page, id, element)
    if (!target) continue
    const name = hasText(target, 'aria-label', language) ? YES : contentName(target.children, language)
    if (name === YES) return YES
    if (name > best) best = name
  }
  if (hasText(element, 'aria-label', language)) return YES
  if (fromContent) {
    const name = contentName(element.children, language)
    if (name === YES) return YES
    if (name > best) best = name
  }
  if (hasText(element, 'title', language)) return YES
  return best
}

/** Whether an element has no content at all: no children, or only texts known to be blank in every language. */
export function isEmpty(list: readonly RenderedNode[]): boolean {
  return list.every(node => node.kind === 'text' && node.value.known && (node.value.value === null || node.value.value === undefined || textIsBlankEverywhere(node.value.value)))
}

function textIsBlankEverywhere(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() === ''
  if (isTranslated(value)) return Object.values(value).every(item => typeof item !== 'string' || item.trim() === '')
  return false
}

/** "the Dutch page" style suffix for messages: '' when every language is meant. */
export const inLanguage = (language: Language | null): string => language?.code ? ` (in ${language.code})` : ''

/**
 * Runs a per-language check and reports once when every language fails the same way, or once per failing language
 * otherwise. `check` gives a message or null.
 */
export function perLanguage(languages: readonly Language[], check: (language: Language) => string | null, report: (message: string, language: Language | null) => void): void {
  const results = languages.map(language => ({ language, message: check(language) }))
  const failing = results.filter(result => result.message !== null)
  if (!failing.length) return
  if (failing.length === results.length && failing.every(result => result.message === failing[0]!.message)) {
    report(failing[0]!.message!, null)
    return
  }
  for (const result of failing) report(result.message!, result.language)
}

export { MAYBE, NO, YES }
