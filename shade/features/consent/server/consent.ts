import { asModule, type ServiceContext } from '../../../kernel/context.ts'
import { log } from '../../../kernel/log.ts'
import { isInstalledModuleOn } from '../../../kernel/modules/switch.ts'
import { messagesFrom, moduleCatalogue } from '../../../kernel/messages.ts'
import { registerSiteData } from '../../../modules/delivery/content-delivery/server/index.ts'
import type { PublishedConsentCategory } from '../shared/consent.ts'
import { consentCategoryVersion, moduleConsentCategories, resolveConsentTexts, type RegisteredConsentCategory, type ResolvedConsentCategory } from './manifest.ts'
import { recordConsentConfiguration } from './proof.ts'
import { db } from './data.ts'

/** The module that declared a category: its key's prefix (`<module>.<key>`). */
const installedModuleOf = (category: RegisteredConsentCategory) => category.key.slice(0, category.key.indexOf('.'))

/** A category without the registry's `head` flag, its texts in every language of its module's files: what the version hashes. */
const resolvedOf = ({ head: _head, ...category }: RegisteredConsentCategory): ResolvedConsentCategory => resolveConsentTexts(category, installedModuleOf({ ...category, head: _head }))

/** A category's version, from what its module declared under its short key and its texts. */
export const versionOf = (category: RegisteredConsentCategory) => consentCategoryVersion({ ...resolvedOf(category), key: category.key.slice(category.key.indexOf('.') + 1) })

/**
 * The consent categories that apply now: those of the modules that are on, and of a module that decides (`askWhen`)
 * only while it asks. A module whose `askWhen` fails is asked for: the safer side.
 */
export async function activeConsentCategories(ctx: ServiceContext): Promise<RegisteredConsentCategory[]> {
  const active: RegisteredConsentCategory[] = []
  for (const [plugin, consent] of moduleConsentCategories()) {
    if (!isInstalledModuleOn(plugin)) continue
    if (consent.askWhen) {
      const askWhen = consent.askWhen
      // Thrown at once or later, a failure is caught the same.
      const asks = await Promise.resolve().then(() => askWhen(asModule(ctx, plugin))).catch((error: unknown) => {
        log.warn(`consent: ${plugin}'s askWhen failed, so its categories apply`, { error })
        return true
      })
      if (!asks) continue
    }
    active.push(...consent.categories)
  }
  return active
}

/**
 * Categories as the site's banner gets them: in a page's language (its module's file for it, else its primary's, the
 * site's default language's or English's), each with its version.
 */
export function publicConsentCategories(categories: readonly RegisteredConsentCategory[], locale: string, siteDefault: string): PublishedConsentCategory[] {
  return categories.map((category) => {
    const plugin = installedModuleOf(category)
    const messages = messagesFrom(moduleCatalogue(plugin), locale, siteDefault, plugin)
    return {
      key: category.key,
      label: messages.t(category.label),
      description: messages.t(category.description),
      purpose: messages.t(category.purpose),
      hosts: category.hosts,
      cookies: category.cookies,
      privacyUrl: category.privacyUrl ?? null,
      needsProof: category.needsProof,
      head: category.head,
      version: versionOf(category)
    }
  })
}

/**
 * The site's consent in a page's language (decision 0017 point 6): the categories that apply, and the id of the banner
 * configuration they make (with their texts in every language), logged when it is new (`recordConsentConfiguration`).
 * No categories, no configuration: the site shows no banner. `siteDefault` is the site's default language, which the
 * caller has read with the rest of the site's settings.
 */
export async function siteConsent(ctx: ServiceContext, locale: string, siteDefault: string): Promise<{ categories: PublishedConsentCategory[], configuration: string | null }> {
  const categories = await activeConsentCategories(ctx)
  const configuration = await recordConsentConfiguration(db(ctx), categories.map(category => ({ ...resolvedOf(category), version: versionOf(category) })))
  return { categories: publicConsentCategories(categories, locale, siteDefault), configuration }
}

// Consent registers its site data with delivery (RS9e): the public site data carries the consent categories and the
// banner configuration, and the always-on delivery module imports no switched module.
registerSiteData('consent', {
  siteData: async (ctx, code, siteDefault) => {
    const consent = await siteConsent(ctx, code, siteDefault)
    return { consent: consent.categories, consentConfiguration: consent.configuration }
  }
})
