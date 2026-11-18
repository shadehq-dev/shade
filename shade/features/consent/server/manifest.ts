import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as z from 'zod'
import { CONTENT_SOURCE_KINDS } from '../../../kernel/content-sources.ts'
import { pluginCatalogue, readLocales, textsIn } from '../../../kernel/messages.ts'
import { derivedLinesOf, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import { pluginKey } from '../../../kernel/plugins/names.ts'
import { registerPluginValues } from '../../../kernel/plugins/manifest-parts.ts'
import { ConsentCategory, ConsentExemption } from '../shared/consent.ts'

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * What the plugin's site parts need the visitor's consent for (decisions 0018 point 6, 0049 point 9.3): an embedded
     * map, a video, a tracking pixel. Each category says why (`purpose`), which outside hosts it loads from (each one
     * of its site `allowedSources`), which cookies it sets and for how long, where the outside party's privacy statement
     * is, and whether a choice needs a receipt (`needsProof`). Its texts (`label`, `description`, `purpose`) are keys
     * into the plugin's locale files (`locales/<language>.json`), each in `en.json` at least. While a plugin with
     * categories is on, the site shows its consent banner; the plugin's scripts check
     * `window.shadeConsent.has('<plugin>.<key>')` and listen for the `shade:consent` event before loading anything.
     * A plugin whose site parts need no consent (a head part that sets no cookie and sends nothing elsewhere) says
     * why instead: `exempt: { reason }`. A plugin with site `allowedSources` or a site head part declares one or the
     * other; `shade-plugin build` and the API refuse it otherwise. A plugin with categories and a site head part names
     * the category that gates the head part (`head: '<key>'`): the site renders it inert until the visitor allows that
     * category (decision 0018 point 6). A plugin whose owner may choose to ask (analytics) declares both its exemption
     * and its categories with `askWhen(ctx)`, which reads its own settings: while it answers true the categories apply
     * (and gate the head part), otherwise the exemption does.
     */
    consent?: { categories?: ConsentCategory[], exempt?: ConsentExemption, head?: string, askWhen?: (ctx: ServiceContext) => boolean | Promise<boolean> }
  }
}

/** A category with its defaults filled in, as kept per plugin. */
export type DeclaredConsentCategory = z.output<typeof ConsentCategory>

/** A category as kept per plugin: its key as `<plugin>.<key>`, and whether it gates the plugin's site head part. */
export type RegisteredConsentCategory = DeclaredConsentCategory & { head: boolean }

/** A plugin's consent as kept: its categories (keys `<plugin>.<key>`), and when they apply if the plugin decides. */
export interface RegisteredConsent {
  categories: readonly RegisteredConsentCategory[]
  askWhen?: (ctx: ServiceContext) => boolean | Promise<boolean>
}

/** Each plugin's consent categories (`activeConsentCategories` keeps those of plugins that are on and ask). */
export function pluginConsentCategories(): ReadonlyMap<string, RegisteredConsent> {
  return new Map(categories.entries())
}

/** A category with its texts in every language of its plugin's locale files, by language: what its version hashes. */
export type ResolvedConsentCategory = Omit<DeclaredConsentCategory, 'label' | 'description' | 'purpose'> & Record<'label' | 'description' | 'purpose', Record<string, string>>

/**
 * A category's texts in every language of `plugin`'s locale files (each as `messagesFrom` finds it there, so a file
 * without a key gets English's); none for a plugin without files.
 */
export function resolveConsentTexts(category: DeclaredConsentCategory, plugin: string): ResolvedConsentCategory {
  const catalogue = pluginCatalogue(plugin)
  const languages = Object.keys(catalogue)
  const texts = (key: string) => textsIn(catalogue, key, languages, 'en', plugin)
  return { ...category, label: texts(category.label), description: texts(category.description), purpose: texts(category.purpose) }
}

/**
 * A category's version: a hash of everything it declares, its texts in every language of its plugin's files, so the
 * site asks the visitor again whenever any of it changes, a new language file too (decision 0049 point 9.3). Keys are
 * sorted, so the order a manifest or a file writes them in does not count.
 */
export function consentCategoryVersion(category: ResolvedConsentCategory): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical)
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])]))
    return value
  }
  return createHash('sha256').update(JSON.stringify(canonical(category))).digest('hex').slice(0, 16)
}

/** The hosts of a plugin's site `allowedSources`, of every kind, without duplicates. */
export function siteSourceHosts(plugin: Pick<ShadePlugin, 'allowedSources'>): string[] {
  const site = plugin.allowedSources?.site ?? {}
  return [...new Set(CONTENT_SOURCE_KINDS.flatMap(kind => site[kind] ?? []))]
}

/** Whether a plugin folder's site part has a head part: `site/index.ts` exporting `head` (decision 0009). */
export function hasSiteHead(dir: string): boolean {
  const index = join(dir, 'site', 'index.ts')
  if (!existsSync(index)) return false
  return /export\s+(const|let|var|function)\s+head\b|export\s*\{[^}]*\bhead\b[^}]*\}/.test(readFileSync(index, 'utf8'))
}

/** The parsed categories, or none when the part is malformed (validate says why). */
function parsedCategories(plugin: ShadePlugin): DeclaredConsentCategory[] {
  return (plugin.consent?.categories ?? []).flatMap((category) => {
    const parsed = ConsentCategory.safeParse(category)
    return parsed.success ? [parsed.data] : []
  })
}

const durationText = (duration: DeclaredConsentCategory['cookies'][number]['duration']) => (duration === 'session' ? 'for the session' : `${duration.days} days`)

/**
 * The consent entry's lines (decision 0008): each category's hosts, cookies and proof, or the exemption's reason, so
 * the consent screen, the Plugins page and the approval show them, and a change asks the admin again.
 */
function consentLines(plugin: ShadePlugin): string[] {
  const exempt = ConsentExemption.safeParse(plugin.consent?.exempt)
  const asking = typeof plugin.consent?.askWhen === 'function'
  if (plugin.consent?.exempt !== undefined && exempt.success && !asking) return [`exempt: ${exempt.data.reason}`]
  return [...asking && exempt.success ? [`exempt: ${exempt.data.reason}`, 'asks for consent instead while its settings say so'] : [], ...parsedCategories(plugin).flatMap(category => [
    `category ${category.key}${category.needsProof ? ' (keeps proof of each choice)' : ''}`,
    ...plugin.consent?.head === category.key ? [`category ${category.key} gates its site head part`] : [],
    ...category.hosts.map(host => `category ${category.key} loads from ${host}`),
    ...category.cookies.map(cookie => `category ${category.key} sets ${cookie.firstParty ? 'first-party' : 'third-party'} cookie ${cookie.name} ${durationText(cookie.duration)}`)
  ])]
}

const categories = registerPluginValues<RegisteredConsent>({
  key: 'consent',
  validate: (plugin, problems) => {
    const consent = plugin.consent
    const exempt = consent?.exempt !== undefined
    if (consent !== undefined && (!consent || typeof consent !== 'object')) {
      problems.push('consent must be { categories } or { exempt: { reason } }')
      return
    }
    if (exempt && !ConsentExemption.safeParse(consent?.exempt).success) problems.push('consent.exempt must be { reason }, a reason of 10 to 300 characters')
    const asking = consent?.askWhen !== undefined
    if (asking && typeof consent?.askWhen !== 'function') problems.push('consent.askWhen must be a function (ctx) answering whether to ask')
    if (asking && (!exempt || !consent?.categories?.length)) problems.push('consent.askWhen needs both consent.exempt (while it does not ask) and consent categories (while it does)')
    if (exempt && consent?.categories?.length && !asking) problems.push('declare consent categories or consent.exempt, not both (or both with consent.askWhen)')
    if (consent?.head !== undefined && (typeof consent.head !== 'string' || !consent.categories?.some(category => category.key === consent.head))) {
      problems.push(`consent.head names "${String(consent.head)}", which is not one of its consent categories`)
    }
    const keys = new Set<string>()
    const covered = new Set<string>()
    const sources = new Set(siteSourceHosts(plugin))
    for (const category of consent?.categories ?? []) {
      const parsed = ConsentCategory.safeParse(category)
      if (!parsed.success) {
        problems.push(`consent category "${category.key}": ${parsed.error.issues.map(issue => `${issue.path.join('.') || 'it'}: ${issue.message}`).join('; ')}`)
        continue
      }
      if (keys.has(parsed.data.key)) problems.push(`consent category "${parsed.data.key}" is declared twice`)
      keys.add(parsed.data.key)
      for (const host of parsed.data.hosts) {
        if (!sources.has(host)) problems.push(`consent category "${parsed.data.key}" loads from ${host}, which its site allowedSources do not name`)
        covered.add(host)
      }
    }
    if (!exempt) {
      const uncovered = [...sources].filter(host => !covered.has(host))
      if (uncovered.length) problems.push(`its site allowedSources name ${uncovered.join(', ')}: declare the consent category that loads from them, or consent.exempt with the reason they need no consent`)
    }
  },
  validateFolder: (plugin, dir, problems) => {
    const head = hasSiteHead(dir)
    if (head && !plugin.consent?.categories?.length && plugin.consent?.exempt === undefined) {
      problems.push('its site part has a head part: declare consent categories for what it loads, or consent.exempt with the reason it needs no consent')
    }
    if (head && plugin.consent?.categories?.length && plugin.consent.head === undefined) {
      problems.push('its site part has a head part: name the consent category that gates it (consent.head)')
    }
    if (!head && plugin.consent?.head !== undefined) problems.push('consent.head names a category, but its site part has no head part')
    const declared = parsedCategories(plugin)
    if (!declared.length) return
    let english: Readonly<Record<string, string>>
    try {
      english = readLocales(join(dir, 'locales')).en ?? {}
    } catch (error) {
      problems.push((error as Error).message)
      return
    }
    for (const category of declared) {
      for (const field of ['label', 'description', 'purpose'] as const) {
        if (!english[category[field]]?.trim()) problems.push(`consent category "${category.key}": its ${field} "${category[field]}" is not a text in locales/en.json`)
      }
    }
  },
  capabilityLines: (plugin) => {
    const lines = consentLines(plugin)
    return lines.length ? { consent: lines } : {}
  },
  of: (plugin) => {
    const declared = parsedCategories(plugin)
    if (!declared.length) return undefined
    const askWhen = plugin.consent?.askWhen
    return {
      categories: declared.map(category => ({ ...category, key: pluginKey(plugin.name, category.key), head: plugin.consent?.head === category.key })),
      ...typeof askWhen === 'function' ? { askWhen } : {}
    }
  }
})

// The consent entry (decision 0008 point 1): its categories or its exemption, as lines. Trusted plugins only, never
// optional: the site parts it covers come with the plugin.
registerCapability<Record<string, never>>({
  name: 'consent',
  untrusted: false,
  params: z.strictObject({}),
  lines: plugin => derivedLinesOf(plugin, 'consent'),
  canBeOptional: false,
  available: () => true
})
