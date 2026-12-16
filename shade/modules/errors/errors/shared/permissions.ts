import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The errors module's permissions (decision 0018). */
export const errorsPermissions = defineModulePermissions('errors', {
  namespaces: ['errors'],
  actions: {
    /** Read the error log and the security alerts (decision 0018). Admins only, never part of a custom role. */
    'errors.read': ['admin'],
    /**
     * Resolve and reopen error groups, switch security alert rules on and off (decision 0018). Admins only, never part
     * of a custom role, never a read token's.
     */
    'errors.manage': ['admin', 'in-person']
  },
  // The alert rules' checks (`checkAlerts`, `raiseAlert`).
  system: ['errors.read'],
  /**
   * The operations gate: every view of what failed or how the instance is doing (failed event deliveries, the queue's
   * report and cancelling a job, the system status, the backups' status, the secrets' rotation) checks these.
   */
  shared: ['errors.read', 'errors.manage']
})
