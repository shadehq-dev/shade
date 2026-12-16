import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The settings module's permissions (decision 0010). Maintenance mode's switch is the operations module's (RS9f). */
export const settingsPermissions = defineModulePermissions('settings', {
  namespaces: ['settings'],
  actions: {
    'settings.read': ['never-package', 'never-ai'],
    'settings.update': ['admin']
  },
  // Retention's purge, kv's purge, notify's sending, email's retries.
  system: ['settings.read', 'settings.update'],
  // Every module's settings are read and changed under these two (one `settings.read` reads all of them).
  shared: ['settings.read', 'settings.update']
})
