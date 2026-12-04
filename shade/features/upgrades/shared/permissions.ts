import { defineModulePermissions } from '../../../kernel/module.ts'

/** The operations module's permissions: updates (decision 0004). Maintenance mode is the settings module's. */
export const operationsPermissions = defineModulePermissions('operations', {
  namespaces: ['upgrades'],
  actions: {
    /**
     * See the update history: SHADE's and the modules' versions over time, the migrations and the backup before each
     * (decision 0004 point 6). The admin role only: never a custom role's, a token's, a module's or MCP's.
     */
    'upgrades.read': ['admin', 'in-person'],
    /**
     * Preview an update from a release file: the operator steps, the migrations and the modules that won't run after
     * it (decision 0004 point 6). The admin role only: never a custom role's, a token's, a module's or MCP's.
     */
    'upgrades.preview': ['admin', 'in-person']
  }
})
