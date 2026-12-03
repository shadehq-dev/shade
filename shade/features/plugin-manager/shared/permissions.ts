import { defineModulePermissions } from '../../../kernel/module.ts'

/** The plugins module's permissions (decision 0011). */
export const pluginsPermissions = defineModulePermissions('plugins', {
  namespaces: ['plugins'],
  actions: {
    /** See the plugin catalog. */
    'plugins.read': ['admin'],
    /**
     * Switch plugins on and off, change their settings (decision 0011). Approving a package signs in again
     * (`confirmIdentity`), but switching plugins on and off doesn't: no `reauth`.
     */
    'plugins.manage': ['admin']
  },
  // `plugins.read`: the plugins' health checks; `plugins.manage`: switching off an untrusted plugin the sandbox's
  // watchdog stopped.
  system: ['plugins.read', 'plugins.manage']
})
