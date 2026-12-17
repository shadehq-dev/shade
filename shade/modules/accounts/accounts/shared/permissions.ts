import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The accounts module's actions (decision 0010); accounts' own abilities stay on the accounts' routes (point 27). */
export const accountsPermissions = defineModulePermissions('accounts', {
  namespaces: ['accounts'],
  actions: {
    /**
     * Give and take accounts' roles, which modules declare (decision 0009), on the user's screen. Admins only, never
     * part of a custom role, never a module's: a role may let its members give roles themselves.
     */
    'accounts.roles': ['admin', 'in-person'],
    /**
     * See the organisations accounts belong to (decision 0009 point 28): their members, Memberships and invitations,
     * which are personal data. Admins only, never part of a custom role.
     */
    'accounts.organisations.read': ['admin'],
    /** Start, rename and delete organisations, invite to them and change their members (decision 0009 point 28). */
    'accounts.organisations.manage': ['admin', 'in-person']
  }
})
