import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The repository's root, for the checks that read the admin texts of every folder. */
export const root = fileURLToPath(new URL('../../../../', import.meta.url))

/** The folders that hold one core part each: the features and the business layer's parts (decision 0055). */
export const PART_FOLDERS = ['shade/features', 'shade/business']

/** Each feature's folder of admin texts (a feature without one is left out). */
export function featureLocaleDirs(): string[] {
  return PART_FOLDERS.flatMap(folder => readdirSync(join(root, folder)).map(feature => join(root, folder, feature, 'admin/locales')))
    .filter(dir => existsSync(dir))
}

/** Every folder of admin texts: the app's own, the gallery's and each feature's (a plugin checks its own: checkPluginTexts). */
export function localeDirs(): string[] {
  return [join(root, 'apps/admin/i18n/locales'), join(root, 'apps/admin/gallery/locales'), ...featureLocaleDirs()]
}
