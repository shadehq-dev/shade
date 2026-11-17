import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The repository's root, for the checks that read the admin texts of every folder. */
export const root = fileURLToPath(new URL('../../../../', import.meta.url))

/** Each feature's folder of admin texts (a feature without one is left out). */
export function featureLocaleDirs(): string[] {
  return readdirSync(join(root, 'shade/features'))
    .map(feature => join(root, 'shade/features', feature, 'admin/locales'))
    .filter(dir => existsSync(dir))
}

/** Every folder of admin texts: the app's own, the gallery's and each feature's (a plugin checks its own: checkPluginTexts). */
export function localeDirs(): string[] {
  return [join(root, 'apps/admin/i18n/locales'), join(root, 'apps/admin/gallery/locales'), ...featureLocaleDirs()]
}
