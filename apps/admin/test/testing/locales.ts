import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The repository's root, for the checks that read the admin texts of every folder. */
export const root = fileURLToPath(new URL('../../../../', import.meta.url))

/** The folders that hold one core part each: the features and the business layer's parts (decision 0002). */
export const PART_FOLDERS = ['shade/features', 'shade/business']

/** The folder modules live in: `shade/modules/<module>/<part>` (decision 0019). */
export const MODULES_FOLDER = 'shade/modules'

/** Each part's folder of admin texts: a feature's, a business part's or a module part's (a part without one is left out). */
export function partLocaleDirs(): string[] {
  const dirs = PART_FOLDERS.flatMap(folder => readdirSync(join(root, folder)).map(part => join(root, folder, part, 'admin/locales')))
  for (const module of readdirSync(join(root, MODULES_FOLDER))) {
    for (const part of readdirSync(join(root, MODULES_FOLDER, module))) dirs.push(join(root, MODULES_FOLDER, module, part, 'admin/locales'))
  }
  return dirs.filter(dir => existsSync(dir))
}

/** Every folder of admin texts: the app's own, the gallery's and each part's. */
export function localeDirs(): string[] {
  return [join(root, 'apps/admin/i18n/locales'), join(root, 'apps/admin/gallery/locales'), ...partLocaleDirs()]
}
