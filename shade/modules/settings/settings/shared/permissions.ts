import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The settings module's permissions (decision 0010), with maintenance mode, which its settings screen switches. */
export const settingsPermissions = defineModulePermissions('settings', {
  namespaces: ['settings', 'maintenance'],
  actions: {
    'settings.read': ['never-package', 'never-ai'],
    'settings.update': ['admin'],
    /**
     * Switch maintenance mode on and off, and work in the admin while it is on (decision 0004 point 14). The admin role
     * only: never a custom role's, a token's, a module's or MCP's.
     */
    'maintenance.manage': ['admin', 'in-person']
  },
  // Retention's purge, kv's purge, notify's sending, email's retries.
  system: ['settings.read', 'settings.update'],
  // Every module's settings are read and changed under these two (one `settings.read` reads all of them).
  shared: ['settings.read', 'settings.update']
})
