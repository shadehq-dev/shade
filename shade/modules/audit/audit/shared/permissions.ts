import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The audit module's permissions (decision 0010). */
export const auditPermissions = defineModulePermissions('audit', {
  namespaces: ['audit'],
  actions: {
    'audit.read': ['admin'],
    /**
     * Export the audit log as CSV or NDJSON after signing in again (decision 0018 point 12). The admin role only:
     * never a custom role's, a token's, a module's or MCP's.
     */
    'audit.export': ['admin', 'in-person', 'reauth']
  }
})
