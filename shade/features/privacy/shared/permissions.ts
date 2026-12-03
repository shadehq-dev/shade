import { defineModulePermissions } from '../../../kernel/module.ts'

/** The privacy module's permissions (decision 0010). */
export const privacyPermissions = defineModulePermissions('privacy', {
  namespaces: ['private'],
  actions: {
    /**
     * Read records that hold personal data: accounts, the email log. Admins only, never part of a custom role
     * (`settings.read` is, for the settings screens).
     */
    'private.read': ['admin']
  },
  // Checked by every module that shows a record holding personal data.
  shared: ['private.read']
})
