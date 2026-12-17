import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The backups module's permissions (decision 0007 point 10). */
export const backupsPermissions = defineModulePermissions('backups', {
  namespaces: ['backups'],
  actions: {
    /**
     * Download a backup from the admin, still encrypted, after signing in again (decision 0007 point 10). The admin
     * role only: never a custom role's, a token's, a module's or MCP's.
     */
    'backups.download': ['admin', 'in-person', 'reauth']
  }
})
