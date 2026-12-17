import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The modules module's permissions (decision 0011). */
export const modulesPermissions = defineModulePermissions('packages', {
  namespaces: ['packages'],
  actions: {
    /** See the module catalog. */
    'packages.read': ['admin'],
    /**
     * Switch modules on and off, change their settings (decision 0011). Approving a package signs in again
     * (`confirmIdentity`), but switching modules on and off doesn't: no `reauth`.
     */
    'packages.manage': ['admin']
  },
  // `packages.read`: the modules' health checks; `packages.manage`: switching off an untrusted module the sandbox's
  // watchdog stopped.
  system: ['packages.read', 'packages.manage']
})
