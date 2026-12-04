import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fittingLanguage } from './languages.ts'

/*
 * What visitors read, in any language as files (decision 0008 point 7, batch ES2): core's texts (`shade/locales`) and
 * each module's (`locales/` in its folder) are one `<language>.json` per language, read into a catalogue by key. A
 * third language is one more file: no code names a language. The admin's own texts stay in the admin's i18n
 * (decision 0017 point 1).
 */

/** Texts by language, then by key (`emails.order.subject`). */
export type MessageCatalogue = Readonly<Record<string, Readonly<Record<string, string>>>>

/** A language a file may be named for: `de`, `nl-BE`, `pt-BR`. */
const LANGUAGE_FILE = /^([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\.json$/

/** `{name}`: a value to fill in. Other braces are plain text. */
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g

function flatten(value: unknown, prefix: string, into: Record<string, string>, file: string): void {
  if (typeof value === 'string') {
    into[prefix] = value
    return
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${file}: ${prefix || 'the file'} is not a text or an object of texts`)
  for (const [key, item] of Object.entries(value)) flatten(item, prefix ? `${prefix}.${key}` : key, into, file)
}

/**
 * The catalogue in a folder: each `<language>.json` an object of texts, nested or not (`{ "emails": { "subject": … } }`
 * is the key `emails.subject`). Empty when there is no folder. Throws on a file that is not one, so a broken file
 * stops the load instead of showing keys to visitors; other files in the folder are left alone.
 */
export function readLocales(dir: string): MessageCatalogue {
  if (!existsSync(dir)) return {}
  const catalogue: Record<string, Record<string, string>> = {}
  for (const name of readdirSync(dir).sort()) {
    const language = LANGUAGE_FILE.exec(name)?.[1]
    if (!language) continue
    const file = join(dir, name)
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      throw new Error(`${file} is not JSON: ${(error as Error).message}`, { cause: error })
    }
    const texts: Record<string, string> = {}
    flatten(parsed, '', texts, file)
    catalogue[language] = texts
  }
  return catalogue
}

const catalogues = new Map<string, MessageCatalogue>()

/** Sets a module's catalogue when it loads (`loadModules`), in place of an earlier load's. */
export function setModuleMessages(plugin: string, catalogue: MessageCatalogue): void {
  catalogues.set(plugin, catalogue)
}

/** A module's catalogue; empty for a module without locale files. */
export function moduleCatalogue(plugin: string): MessageCatalogue {
  return catalogues.get(plugin) ?? {}
}

let coreDir: string | undefined
let core: MessageCatalogue | undefined

/**
 * Where core's own locale files are: the API sets it (`LOCALES_DIR`), since its built bundle has no `shade/locales`
 * beside it. Unset, they are read from the source tree (tests, scripts, development).
 */
export function configureCoreLocales(dir: string): void {
  coreDir = dir
  core = undefined
}

/** Core's catalogue, read once. */
export function coreCatalogue(): MessageCatalogue {
  core ??= readLocales(coreDir ?? fileURLToPath(new URL('../locales', import.meta.url)))
  return core
}

/** Texts in one language, with the languages to fall back on. */
export interface Messages {
  /** The language the texts are in: the first in the catalogue of the page's language, its primary, the site's, English. */
  readonly language: string
  /** The text of `key` with its `{name}` values filled in as plain text. Throws for a key no language has. */
  t: (key: string, values?: Readonly<Record<string, string | number>>) => string
  /** Whether a language in the chain has the key. */
  has: (key: string) => boolean
}

/** The languages to look a key up in, best first: the page's (or its primary's), the site's default, English, the rest. */
function chainOf(catalogue: MessageCatalogue, language: string | null | undefined, siteDefault: string): string[] {
  const available = Object.keys(catalogue)
  const wanted = [fittingLanguage(language, available), fittingLanguage(siteDefault, available), fittingLanguage('en', available)]
  return [...new Set([...wanted.filter((found): found is string => !!found), ...available])]
}

/** Fills `{name}` with its value; a placeholder without one stays as written. */
export function fillMessage(text: string, values: Readonly<Record<string, string | number>> = {}): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole))
}

/**
 * A catalogue's texts for a page's `language` (`nl-BE`, or an `Accept-Language` header): each key from the first of
 * the page's language, its primary code, the site's default and English that has it. `owner` names the catalogue in
 * the error a missing key throws.
 */
export function messagesFrom(catalogue: MessageCatalogue, language: string | null | undefined, siteDefault: string, owner: string): Messages {
  const chain = chainOf(catalogue, language, siteDefault)
  const find = (key: string) => {
    for (const each of chain) {
      const text = catalogue[each]?.[key]
      if (text !== undefined) return text
    }
    return undefined
  }
  return {
    language: chain[0] ?? 'en',
    t: (key, values) => {
      const text = find(key)
      if (text === undefined) throw new Error(`No text "${key}" in ${owner}'s locale files`)
      return fillMessage(text, values)
    },
    has: key => find(key) !== undefined
  }
}

/**
 * A key's text in each of `languages` (a site's), each as `messagesFrom` finds it: what a text stored per language
 * starts as (a starter's words, a default email or consent text).
 */
export function textsIn(catalogue: MessageCatalogue, key: string, languages: readonly string[], siteDefault: string, owner: string): Record<string, string> {
  return Object.fromEntries(languages.map(language => [language, messagesFrom(catalogue, language, siteDefault, owner).t(key)]))
}
