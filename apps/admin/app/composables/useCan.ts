import { can, setCustomRoles } from '@shadecms/shade/core/permissions'
import type { Action } from '@shadecms/shade/schema'

/** The custom role last given to the permission check, so it is set once per change, not on every check. */
let registered = ''

/**
 * Permission check for the UI, using the same `ROLE_PERMISSIONS` as the server. An editor with a custom role
 * (decision 0036) is checked against that role's actions, which `/api/auth/me` sends with the user.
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
    const current = user.value
    const role = current?.role === 'editor' ? current.customRole : null
    const signature = role ? `${role.key}:${role.actions.join(',')}` : ''
    if (signature !== registered) {
      setCustomRoles(role ? [role] : [])
      registered = signature
    }
    return can(current ? { ...current, customRole: role?.key ?? null } : current, action)
  }
}
