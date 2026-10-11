import { can } from '@shadecms/shade/core/permissions'
import type { Action } from '@shadecms/shade/schema'

/**
 * Permission check for the UI, using the same `ROLE_PERMISSIONS` as the server.
 * Actions of plugins that are off are refused (usePluginSwitch). UI hiding is a convenience only — the server
 * enforces every action.
 *
 * @example const can = useCan(); v-if="can('users.read')"
 */
export function useCan() {
  const { user } = useSession()
  // Read so that checks re-run when plugins are switched on or off (usePluginSwitch).
  const plugins = useState<string[] | null>('plugin-switch', () => null)
  return (action: Action): boolean => {
    void plugins.value
    return can(user.value, action)
  }
}
