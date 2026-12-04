import { defineModulePermissions } from '../../../kernel/module.ts'

/** The modules module's permissions (decision 0011). */
export const modulesPermissions = defineModulePermissions('plugins', {
  namespaces: ['plugins'],
  actions: {
    /** See the module catalog. */
    'plugins.read': ['admin'],
    /**
     * Switch modules on and off, change their settings (decision 0011). Approving a package signs in again
     * (`confirmIdentity`), but switching modules on and off doesn't: no `reauth`.
     */
    'plugins.manage': ['admin']
  },
  // `plugins.read`: the modules' health checks; `plugins.manage`: switching off an untrusted module the sandbox's
  // watchdog stopped.
  system: ['plugins.read', 'plugins.manage']
})
