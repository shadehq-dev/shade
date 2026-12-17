import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The programs module's permissions (decision 0006 point 2). */
export const programsPermissions = defineModulePermissions('programs', {
  namespaces: ['programs'],
  actions: {
    /** See the client's programs and their declarations (decision 0006 point 2). Admins only, never a custom role's. */
    'programs.read': ['admin', 'in-person'],
    /**
     * Register, approve and revoke the client's programs, which gives each one a token of its own (decision 0006 point
     * 2). Admins only: never a custom role's, a module's, a program's, MCP's or the system's. Approving a program signs
     * in again (`confirmIdentity`), registering and revoking don't: no `reauth`.
     */
    'programs.manage': ['admin', 'in-person']
  }
})
