// Every feature's part of the manifest, so the manifest's parts are all known.
import '../../exports/manifest-parts.ts'
import { ADMIN_HOST_COMPONENTS, ADMIN_HOST_IMPORTS, ADMIN_VUE_IMPORTS } from '../../features/plugin-manager/shared/admin-host.ts'
import { CORE_PARTS } from '../../kernel/plugins/define.ts'
import { manifestParts } from '../../kernel/plugins/manifest-parts.ts'
import type { ActualNames } from '../contract.ts'
import { sdkExports } from './exports.ts'

/*
 * What this SHADE actually offers plugins, in the contract's entries (decision 0009): each SDK entry point's exports,
 * the manifest's parts (the core parts and every feature part), and the admin host's imports and components, which a
 * plugin's admin screens use without importing them (decision 0009). For `sdk.test.ts` and the contract's tools.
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
    [MANIFEST_ENTRY]: each([...CORE_PARTS, ...manifestParts().map(part => part.key)], 'part'),
    [ADMIN_IMPORTS_ENTRY]: each(ADMIN_HOST_IMPORTS, 'import'),
    [ADMIN_VUE_ENTRY]: each(ADMIN_VUE_IMPORTS, 'import'),
    [ADMIN_COMPONENTS_ENTRY]: each(ADMIN_HOST_COMPONENTS, 'component')
  }
}
