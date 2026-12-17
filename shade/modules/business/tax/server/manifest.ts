import { registerManifestPart } from '../../../../kernel/modules/manifest-parts.ts'
import { registerTaxSales, unregisterTaxSales, type TaxSalesSource } from './oss.ts'

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /**
     * Its sales and refunds charged at another EU country's VAT under One-Stop-Shop, for the business's One-Stop-Shop
     * report (decision 0002 point 21.6; trusted modules only, experimental).
     */
    taxSales?: TaxSalesSource
  }
}

/** The modules this feature part registered, so a new load can forget them. */
const registered = new Set<string>()

registerManifestPart({
  key: 'taxSales',
  validate: (plugin, problems) => {
    if (plugin.taxSales !== undefined && typeof plugin.taxSales !== 'function') problems.push('taxSales must be a function')
  },
  reset: () => {
    for (const plugin of registered) unregisterTaxSales(plugin)
    registered.clear()
  },
  register: (plugin) => {
    if (!plugin.taxSales) return
    registerTaxSales(plugin.name, plugin.taxSales)
    registered.add(plugin.name)
  }
  // An untrusted module with this part is refused: it needs no capability an untrusted module may have.
})
