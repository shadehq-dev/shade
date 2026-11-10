import { ancestors } from './branches.ts'
import type { RuleContext } from './context.ts'
import { quote } from './report.ts'
import type { Known, RenderedElement, RenderedText } from './render.ts'
import { hasOwnText, literal, textIn, type Language } from './text.ts'

/*
 * The language of parts (WCAG 3.1.2). A text is stored per language (decision 0005), and a language's page shows the
 * default language's text where a text has none of its own: then the English page reads a Dutch sentence, and a
 * screen reader pronounces it as English unless an element around it says `lang="nl"`. Where the tree marks a part
 * with `lang`, the mark should match: a text marked `fr` that has its own English and Dutch texts is not French.
 *
 * Both are warnings: a page may be published before every text is translated, and the renderer may mark fallback
 * text itself (to settle with B4).
 */

const primary = (code: string) => code.split('-')[0]!.toLowerCase()
const sameLanguage = (a: string, b: string) => primary(a) === primary(b)

/** The language the tree marks a node with: the nearest `lang` on it or around it. */
function markedLanguage(node: RenderedElement | RenderedText): string | undefined {
  for (const element of [...node.kind === 'element' ? [node] : [], ...ancestors(node)]) {
    const lang = literal(element, 'lang')
    if (lang) return lang
  }
  return undefined
}

const TEXT_ATTRIBUTES = ['alt', 'aria-label', 'title', 'placeholder'] as const

/** Whether a known text per language differs between its languages (it is translated, not one phrase kept as is). */
function differs(value: Known): boolean {
  if (!value.known || typeof value.value !== 'object' || value.value === null) return false
  const texts = new Set(Object.values(value.value as Record<string, unknown>).filter(text => typeof text === 'string').map(text => (text as string).trim()))
  return texts.size > 1
}

export function checkLanguages(context: RuleContext): void {
  const { page, reporter, languages } = context
  const fallback = languages[0]?.fallback
  if (!fallback) return

  const check = (anchor: RenderedElement | RenderedText, value: Known, language: Language, what: string) => {
    if (!value.known || typeof value.value !== 'object' || value.value === null) return
    const text = textIn(value, language)
    if (!text?.trim()) return
    const marked = markedLanguage(anchor)
    if (!hasOwnText(value, language)) {
      if (marked && sameLanguage(marked, fallback)) return
      reporter.add('lang-fallback', anchor, `${what} ${quote(text)} has no ${language.code} text, so the ${language.code} page shows the ${fallback} text without saying it is ${fallback}: translate it`, { language: language.code ?? undefined })
      return
    }
    if (marked && !sameLanguage(marked, language.code!) && differs(value)) {
      reporter.add('lang-mismatch', anchor, `${what} ${quote(text)} is marked as ${marked} (lang), but it has its own ${language.code} text: remove the mark, or keep the text the same in every language if it is ${marked}`, { language: language.code ?? undefined })
    }
  }

  for (const language of languages) {
    for (const text of page.texts) check(text, text.value, language, 'This text')
    for (const element of page.elements) {
      if (element.synthetic) continue
      for (const name of TEXT_ATTRIBUTES) {
        const value = element.attributes.get(name)
        if (value) check(element, value, language, `Its ${name}`)
      }
    }
  }
}
