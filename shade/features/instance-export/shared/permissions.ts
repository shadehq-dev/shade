import { defineModulePermissions } from '../../../kernel/module.ts'

/** The export module's permissions (decision 0007 point 11). */
export const exportPermissions = defineModulePermissions('export', {
  namespaces: ['instance'],
  actions: {
    /**
     * Export the whole instance as one readable `.tar` after signing in again (decision 0007 point 11). The admin role
     * only: never a custom role's, a token's, a plugin's or MCP's.
     */
    'instance.export': ['admin', 'in-person', 'reauth'],
    /**
     * Load a content export into an empty instance (decision 0007 point 11.12), from the console only. The admin role
     * only: never a custom role's, a token's, a plugin's or MCP's.
     */
    'instance.import': ['admin', 'in-person']
  }
})
