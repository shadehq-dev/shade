import { defineModulePermissions } from '../../../kernel/module.ts'

/** The settings module's permissions (decision 0010). */
export const settingsPermissions = defineModulePermissions('settings', {
  namespaces: ['settings'],
  actions: {
    'settings.read': ['never-plugin', 'never-ai'],
    'settings.update': ['admin']
  },
  // Retention's purge, kv's purge, notify's sending, email's retries.
  system: ['settings.read', 'settings.update']
})
