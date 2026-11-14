import Prism from './prism.ts'
import 'prismjs/components/prism-typescript.js'
import 'prismjs/components/prism-json.js'
import 'prismjs/components/prism-bash.js'
import type { TemplateNode } from './resolved.ts'

/*
 * Code samples (`shade:code`, UI review 6c): highlighted when the page renders, on the server, with Prism's tokenizer
 * (MIT), so no tokenizer goes to the visitor's browser. Prism gives a token tree; it becomes text and `span` elements,
 * never HTML, each span classed by its kind (`shade-token--keyword`), which `render.css` colours from the theme.
 */

/** Prism's grammar per language a code sample may name (`CODE_LANGUAGES`); `plain` has none. */
const GRAMMARS: Record<string, string> = { html: 'markup', css: 'css', javascript: 'javascript', typescript: 'typescript', json: 'json', bash: 'bash' }

/** A token kind as a class: Prism's names are lowercase words joined by `-`; anything else is left without a class. */
const kindClass = (type: string) => (/^[a-z][a-z-]{0,31}$/.test(type) ? ` shade-token--${type}` : '')

function nodesOf(token: string | Prism.Token | (string | Prism.Token)[]): TemplateNode[] {
  if (typeof token === 'string') return token ? [{ kind: 'text', text: token }] : []
  if (Array.isArray(token)) return token.flatMap(nodesOf)
  return [{ kind: 'element', tag: 'span', attributes: { class: `shade-token${kindClass(token.type)}` }, children: nodesOf(token.content) }]
}

/** `code` as text and spans, highlighted for `language` (as text alone for `plain` or a language it doesn't know). */
export function highlightCode(code: string, language: string): TemplateNode[] {
  const grammar = Object.hasOwn(GRAMMARS, language) ? Prism.languages[GRAMMARS[language]!] : undefined
  if (!grammar) return code ? [{ kind: 'text', text: code }] : []
  return nodesOf(Prism.tokenize(code, grammar))
}
