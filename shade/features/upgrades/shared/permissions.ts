import { defineModulePermissions } from '../../../kernel/module.ts'

/** The operations module's permissions: maintenance mode and updates (decision 0004). */
export const operationsPermissions = defineModulePermissions('operations', {
  namespaces: ['maintenance', 'upgrades'],
  actions: {
    /**
     * Switch maintenance mode on and off, and work in the admin while it is on (decision 0004 point 14). The admin role
     * only: never a custom role's, a token's, a plugin's or MCP's.
     */
    'maintenance.manage': ['admin', 'in-person'],
    /**
     * See the update history: SHADE's and the plugins' versions over time, the migrations and the backup before each
     * (decision 0004 point 6). The admin role only: never a custom role's, a token's, a plugin's or MCP's.
     */
    'upgrades.read': ['admin', 'in-person'],
    /**
     * Preview an update from a release file: the operator steps, the migrations and the plugins that won't run after
     * it (decision 0004 point 6). The admin role only: never a custom role's, a token's, a plugin's or MCP's.
     */
    'upgrades.preview': ['admin', 'in-person']
  }
})
