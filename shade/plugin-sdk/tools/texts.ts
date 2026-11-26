import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ShadePlugin } from '../../kernel/plugins/define.ts'
// The manifest's feature parts (collections), declared by their features' `manifest.ts`.
import type {} from '../../exports/manifest-parts.ts'

/*
 * A plugin's texts in both admin languages (decision 0017, known issue 3.3), checked the way SHADE checks its own:
 * - its admin texts: the same keys in every `<language>.json` of its `admin.locales` folder, and every key its admin
 *   code uses present in English;
 * - its definitions' texts (collection and field labels, help, choices) are written in English and
 *   shown in Dutch through `labels.nl.json` in the same folder (English → Dutch);
 * - the fixed error messages its server code sends (notFound, validation and the like, and issue messages) are shown
 *   in Dutch through `errors.nl.json` there; an error by key (decision 0003 point 19: `notFound({ key, params }, sentence)`, the
 *   key under `<plugin>.errors.`) through that key of its admin texts, so a message with a value in it is translated.
 * SHADE's admin merges a plugin's `labels.nl.json` and `errors.nl.json` with its own. `checkPluginTexts` lists what is
 * missing or left over; a plugin's tests expect it to be empty (`@shadestack/plugin-sdk/testing`).
 */

/** Translation keys (`commerce.settings.vat`) go through the admin's i18n instead. */
const KEY = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/

interface Node { [key: string]: unknown }

function fromFields(fields: unknown, out: Set<string>): void {
  if (!Array.isArray(fields)) return
  for (const field of fields as Node[]) {
    for (const key of ['label', 'help', 'addLabel', 'placeholder'] as const) if (typeof field[key] === 'string') out.add(field[key] as string)
    if (Array.isArray(field.options)) for (const option of field.options as Node[]) if (typeof option.label === 'string') out.add(option.label)
    fromFields(field.fields, out)
  }
}

/** The texts collection definitions show in the admin, except translation keys, sorted. */
export function definitionTexts(collections: readonly unknown[]): string[] {
  const out = new Set<string>()
  for (const collection of collections as Node[]) {
    const labels = collection.labels as { singular?: string, plural?: string } | undefined
    if (labels?.singular) out.add(labels.singular)
    if (labels?.plural) out.add(labels.plural)
    const group = (collection.admin as { group?: string } | undefined)?.group
    if (group) out.add(group)
    fromFields(collection.fields, out)
  }
  return [...out].filter(text => text.trim() && !KEY.test(text)).sort()
}

// Written so that they never match themselves: this file is server code too. An issue's message followed by its key
// (`message: '…', key: '…'`, or a refinement's `message: '…', params: { key: '…' }`) is said by that key, not collected.
const MESSAGE_PATTERNS = [
  /\b(?:conflict|validation|notFound|forbidden|unauthorized|serviceUnavailable|rateLimited)\('((?:[^'\\]|\\.)*)'/g,
  /\bmessage:[ ]'((?:[^'\\]|\\.)*)'(?!,[ ](?:key:|params:[ ]\{[ ]key:))/g
]

/** Server code under `dir`: `.ts` files outside admin, site, locales and dependencies, tests left out. */
function serverFiles(dir: string, skip: readonly string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return skip.includes(entry.name) ? [] : serverFiles(path, skip)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })
}

/**
 * An error by key (decision 0003 point 19): the helper called with `{ key, params }` first, and any other message's key under
 * `<name>.errors.` (an issue's `key`, a refinement's `params: { key }`, a `MessageKey` kept in a constant).
 */
const MESSAGE_KEY_PATTERNS = [
  /\b(?:conflict|validation|notFound|forbidden|unauthorized|serviceUnavailable|rateLimited)\(\{[ ]?key:[ ]'([^']+)'/g,
  /\bkey:[ ]'([a-z][A-Za-z0-9]*\.errors\.[A-Za-z0-9.]+)'/g
]

/** The keys of the errors by key in the server code under each of `dirs` (decision 0003 point 19), sorted. */
export function serverMessageKeys(dirs: readonly string[], skip: readonly string[] = ['node_modules', 'admin', 'site', 'locales', 'dist', 'e2e', '.output', '.nuxt', '.data']): string[] {
  const out = new Set<string>()
  for (const file of dirs.flatMap(dir => serverFiles(dir, skip))) {
    const text = readFileSync(file, 'utf8')
    for (const pattern of MESSAGE_KEY_PATTERNS) for (const match of text.matchAll(pattern)) out.add(match[1]!)
  }
  return [...out].sort()
}

/**
 * The fixed error messages in the server code under each of `dirs`, sorted. Messages with values filled in (template
 * strings) are not collected; they stay English.
 */
export function serverMessages(dirs: readonly string[], skip: readonly string[] = ['node_modules', 'admin', 'site', 'locales', 'dist', 'e2e', '.output', '.nuxt', '.data']): string[] {
  const out = new Set<string>()
  for (const file of dirs.flatMap(dir => serverFiles(dir, skip))) {
    const text = readFileSync(file, 'utf8')
    for (const pattern of MESSAGE_PATTERNS) for (const match of text.matchAll(pattern)) out.add(match[1]!.replace(/\\'/g, '\''))
  }
  return [...out].filter(message => message.trim()).sort()
}

function keysOf(value: unknown, prefix = ''): string[] {
  if (typeof value === 'string') return [prefix]
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => keysOf(child, prefix ? `${prefix}.${key}` : key))
}

/** Each text with its key. */
function textsOf(value: unknown, prefix = ''): [string, string][] {
  if (typeof value === 'string') return [[prefix, value]]
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => textsOf(child, prefix ? `${prefix}.${key}` : key))
}

/**
 * A text the admin's i18n takes for HTML (`<name>`, `</b>`): in development it refuses the whole file, and then every
 * text of that language, core's too, shows as its key.
 */
const HTML_LIKE = /<\/?[A-Za-z]/

const readJson = (file: string): Record<string, unknown> => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> : {})

function adminFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'locales' ? [] : adminFiles(path)
    return /\.(vue|ts)$/.test(entry.name) ? [path] : []
  })
}

/** What is missing or left over in the texts of the plugin in `dir` (its manifest `plugin`); empty when all is well. */
export function checkPluginTexts(plugin: ShadePlugin, dir: string): string[] {
  const problems: string[] = []
  const locales = plugin.admin?.locales ? join(dir, plugin.admin.locales) : null
  const en = locales ? readJson(join(locales, 'en.json')) : {}
  const nl = locales ? readJson(join(locales, 'nl.json')) : {}
  const enKeys = keysOf(en).sort()
  const nlKeys = new Set(keysOf(nl))
  for (const key of enKeys) if (!nlKeys.has(key)) problems.push(`nl.json lacks ${key}`)
  for (const key of nlKeys) if (!enKeys.includes(key)) problems.push(`en.json lacks ${key}`)
  for (const [file, texts] of [['en.json', en], ['nl.json', nl]] as const) {
    for (const [key, text] of textsOf(texts)) {
      if (HTML_LIKE.test(text)) problems.push(`${file}'s ${key} looks like HTML (${text.match(HTML_LIKE)![0]}…): the admin refuses the whole file, so write it without angle brackets`)
      // The admin's i18n reads `@` as a link to another text and refuses the whole file on a bad one, as for HTML.
      if (text.replaceAll('{\'@\'}', '').includes('@')) problems.push(`${file}'s ${key} has a bare @: the admin refuses the whole file, so write it {'@'}`)
    }
  }

  // Literal keys in its admin code: t('a.b'), te('a.b').
  for (const file of adminFiles(join(dir, 'admin'))) {
    for (const match of readFileSync(file, 'utf8').matchAll(/\$?\bt[ec]?\(\s*'([\w.-]+)'/g)) {
      if (!enKeys.includes(match[1]!) && !enKeys.some(key => key.startsWith(`${match[1]}.`))) problems.push(`en.json lacks ${match[1]} (used in ${file.slice(dir.length + 1)})`)
    }
  }

  const texts = definitionTexts(plugin.collections ?? [])
  const labels = (locales ? readJson(join(locales, 'labels.nl.json')) : {}) as Record<string, string>
  for (const text of texts) if (!labels[text]) problems.push(`labels.nl.json lacks "${text}"`)
  for (const text of Object.keys(labels)) if (!texts.includes(text)) problems.push(`labels.nl.json has "${text}", which no definition shows`)

  const messages = serverMessages([dir])
  const errors = (locales ? readJson(join(locales, 'errors.nl.json')) : {}) as Record<string, string>
  for (const message of messages) if (!errors[message]) problems.push(`errors.nl.json lacks "${message}"`)
  for (const message of Object.keys(errors)) if (!messages.includes(message)) problems.push(`errors.nl.json has "${message}", which the server code no longer sends`)

  // Its errors by key (decision 0003 point 19): each key under its own name, in both languages.
  // Under the plugin's name as its admin texts write it: `dev-probe` is `devProbe`.
  const namespace = plugin.name.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase())
  const keyed = serverMessageKeys([dir])
  for (const key of keyed) {
    if (!key.startsWith(`${namespace}.`)) problems.push(`the error key ${key} is not the plugin's own: start it with ${namespace}.`)
    else if (!enKeys.includes(key)) problems.push(`en.json lacks ${key} (an error's key)`)
  }

  if (!locales && (texts.length || messages.length || keyed.length)) problems.push('admin.locales is not set: its texts have no Dutch')
  return problems
}
