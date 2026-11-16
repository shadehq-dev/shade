import { asPlugin, type ServiceContext } from '../../../kernel/context.ts'
import { log } from '../../../kernel/log.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { siteText, type PublishedConsentCategory } from '../shared/consent.ts'
import { consentCategoryVersion, pluginConsentCategories, type RegisteredConsentCategory } from './manifest.ts'
import { recordConsentConfiguration } from './proof.ts'

/** A category without the registry's `head` flag: what the plugin declared, which the version hashes. */
const withoutHead = ({ head: _head, ...category }: RegisteredConsentCategory) => category

/** A category's version, from what its plugin declared under its short key. */
export const versionOf = (category: RegisteredConsentCategory) => consentCategoryVersion({ ...withoutHead(category), key: category.key.slice(category.key.indexOf('.') + 1) })

/**
 * The consent categories that apply now: those of the plugins that are on, and of a plugin that decides (`askWhen`)
 * only while it asks. A plugin whose `askWhen` fails is asked for: the safer side.
 */
export async function activeConsentCategories(ctx: ServiceContext): Promise<RegisteredConsentCategory[]> {
  const active: RegisteredConsentCategory[] = []
  for (const [plugin, consent] of pluginConsentCategories()) {
    if (!isPluginOn(plugin)) continue
    if (consent.askWhen) {
      const askWhen = consent.askWhen
      // Thrown at once or later, a failure is caught the same.
      const asks = await Promise.resolve().then(() => askWhen(asPlugin(ctx, plugin))).catch((error: unknown) => {
        log.warn(`consent: ${plugin}'s askWhen failed, so its categories apply`, { error })
        return true
      })
      if (!asks) continue
    }
    active.push(...consent.categories)
  }
  return active
}

/** Categories as the site's banner gets them: in a page's language, each with its version. */
export function publicConsentCategories(categories: readonly RegisteredConsentCategory[], locale: string): PublishedConsentCategory[] {
  return categories.map(category => ({
    key: category.key,
    label: siteText(category.label, locale),
    description: siteText(category.description, locale),
    purpose: siteText(category.purpose, locale),
    hosts: category.hosts,
    cookies: category.cookies,
    privacyUrl: category.privacyUrl ?? null,
    needsProof: category.needsProof,
    head: category.head,
    version: versionOf(category)
  }))
}

/**
 * The site's consent in a page's language (decision 0018 point 6): the categories that apply, and the id of the banner
 * configuration they make, logged when it is new (`recordConsentConfiguration`). No categories, no configuration: the
 * site shows no banner.
 */
export async function siteConsent(ctx: ServiceContext, locale: string): Promise<{ categories: PublishedConsentCategory[], configuration: string | null }> {
  const categories = await activeConsentCategories(ctx)
  const configuration = await recordConsentConfiguration(ctx.db, categories.map(category => ({ ...withoutHead(category), version: versionOf(category) })))
  return { categories: publicConsentCategories(categories, locale), configuration }
}
