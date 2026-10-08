import { can } from '@shadecms/shade/core/permissions'
import type { Action } from '@shadecms/shade/schema'

/**
 * Permission check for the UI, using the same `ROLE_PERMISSIONS` as the server.
 * UI hiding is a convenience only — the server enforces every action.
 *
 * @example const can = useCan(); v-if="can('users.read')"
 */
export function useCan() {
  const { user } = useSession()
  return (action: Action): boolean => can(user.value, action)
}
