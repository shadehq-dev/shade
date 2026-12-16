import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The email module's permissions (decision 0010 point 16). */
export const emailPermissions = defineModulePermissions('email', {
  namespaces: ['email'],
  actions: {
    /**
     * Send core's own email (decision 0010 point 16): alerts, invitations, password links, form notifications. Held by
     * the `system` actor and admins; services that send mail for a person send it as the system (`systemContext`). A
     * module's mail needs its `email` capability instead, never this action.
     */
    'email.send': ['admin']
  },
  // Core's own email.
  system: ['email.send']
})
