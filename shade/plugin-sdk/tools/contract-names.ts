// Every feature's part of the manifest, so the manifest's parts are all known.
import '../../exports/plugin-slots'
import { ADMIN_HOST_COMPONENTS, ADMIN_HOST_IMPORTS, ADMIN_VUE_IMPORTS } from '../../features/plugin-manager/shared/admin-host'
import { KERNEL_PARTS } from '../../platform/plugins/define'
import { pluginSlots } from '../../platform/plugins/slots'
import type { ActualNames } from '../contract'
import { sdkExports } from './exports'

/*
 * What this SHADE actually offers plugins, in the contract's entries (decision 0057): each SDK entry point's exports,
 * the manifest's parts (the kernel's and every feature's slot), and the admin host's imports and components, which a
 * plugin's admin screens use without importing them (decision 0056). For `sdk.test.ts` and the contract's tools.
 */

/** The contract's entries that are not entry points of the SDK. */
export const MANIFEST_ENTRY = 'manifest'
export const ADMIN_IMPORTS_ENTRY = 'admin host imports'
export const ADMIN_VUE_ENTRY = 'admin host Vue imports'
export const ADMIN_COMPONENTS_ENTRY = 'admin host components'

const each = (names: readonly string[], kind: string) => Object.fromEntries([...names].sort().map(name => [name, { kind }]))

export function actualContractNames(): ActualNames {
  return {
    ...sdkExports(),
    [MANIFEST_ENTRY]: each([...KERNEL_PARTS, ...pluginSlots().map(slot => slot.key)], 'part'),
    [ADMIN_IMPORTS_ENTRY]: each(ADMIN_HOST_IMPORTS, 'import'),
    [ADMIN_VUE_ENTRY]: each(ADMIN_VUE_IMPORTS, 'import'),
    [ADMIN_COMPONENTS_ENTRY]: each(ADMIN_HOST_COMPONENTS, 'component')
  }
}
