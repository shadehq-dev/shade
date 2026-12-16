import { inNamespace, repeatProblems } from '../../../../kernel/modules/names.ts'
import { registerManifestPart } from '../../../../kernel/modules/manifest-parts.ts'
import { clearModuleAddresses, registerAddressSource, registerItemPaths, type AddressSource, type ItemPaths } from './addresses.ts'

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /**
     * Where entries live on the site (decision 0012): address sources (`<name>.<source>`, each saying which collections
     * it gives addresses), read by the read models, redirects and the sitemap; and the item paths of collections with
     * item pages, for data sources and links. Counted while the module is on, in load order: an earlier source wins an
     * address two claim.
     */
    paths?: {
      addresses?: AddressSource[]
      itemPaths?: ItemPaths
    }
  }
}

registerManifestPart({
  key: 'paths',
  validate: (plugin, problems) => {
    const paths = plugin.paths as unknown
    if (paths === undefined) return
    if (!paths || typeof paths !== 'object' || Array.isArray(paths)) {
      problems.push('paths must be { addresses?, itemPaths? }')
      return
    }
    for (const key of Object.keys(paths)) if (key !== 'addresses' && key !== 'itemPaths') problems.push(`paths.${key} is not a part SHADE knows`)
    const { addresses, itemPaths } = paths as NonNullable<typeof plugin.paths>
    if (addresses !== undefined && !Array.isArray(addresses)) problems.push('paths.addresses must be a list')
    for (const source of Array.isArray(addresses) ? addresses : []) {
      if (typeof source?.name !== 'string' || !inNamespace(plugin.name, source.name, 'dot')) problems.push(`address source "${String(source?.name)}" must start with "${plugin.name}."`)
      if (typeof source?.covers !== 'function' || typeof source?.list !== 'function') problems.push(`address source "${String(source?.name)}" needs covers and list`)
    }
    problems.push(...repeatProblems('address source', (Array.isArray(addresses) ? addresses : []).map(source => String(source?.name))))
    if (itemPaths !== undefined && typeof itemPaths !== 'function') problems.push('paths.itemPaths must be a function (db, collection, locale)')
  },
  reset: () => clearModuleAddresses(),
  register: (plugin) => {
    for (const source of plugin.paths?.addresses ?? []) registerAddressSource(source, plugin.name)
    if (plugin.paths?.itemPaths) registerItemPaths(plugin.name, plugin.paths.itemPaths)
  }
})
