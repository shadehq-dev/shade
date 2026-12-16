import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The team module's permissions (decision 0010): the team, its tokens and signing in. */
export const teamPermissions = defineModulePermissions('team', {
  namespaces: ['team', 'tokens'],
  actions: {
    'team.read': ['admin', 'in-person'],
    'team.manage': ['admin', 'in-person'],
    /**
     * Give and take a module's team roles on the Team screen (decision 0010 point 3, was a role's `manages`): its grant
     * names the roles. Held through a module's team role, for roles of the same module; admins manage everyone with
     * `team.manage`. Not `admin` for that reason (`team/server/roles.ts`).
     */
    'team.roles.give': ['in-person', 'never-ai'],
    'tokens.read': ['admin', 'in-person'],
    'tokens.manage': ['admin', 'in-person']
  },
  steps: {
    /** Signing in to the admin, by any way; never an AI team member, which works through MCP only. */
    'team.sign-in': ['in-person', 'never-ai'],
    /** Signing in without the identity provider where it is required (decision 0009 point 10.7). */
    'team.sign-in.without-provider': ['admin', 'in-person']
  }
})
