import { can, setCustomRoles } from '@shadestack/core/permissions'
import type { Action } from '@shadestack/core/schema'

/** The custom role last given to the permission check, so it is set once per change, not on every check. */
let registered = ''

/**
 * Permission check for the UI, using the same declarations as the server (`module-permissions.ts`). An editor with a custom role
 * (decision 0010) is checked against that role's grants (decision 0010), which `/api/auth/me` sends with the team member.
 * Actions of modules that are off are refused (useInstalledModuleSwitch). UI hiding is a convenience only — the server
 * enforces every action.
 *
 * @example const can = useCan(); v-if="can('team.read')"
 */
export function useCan() {
  const { teamMember } = useSession()
  // Read so that checks re-run when modules are switched on or off (useInstalledModuleSwitch).
  const plugins = useState<string[] | null>(STATE_KEYS.installedModuleSwitch, () => null)
  return (action: Action): boolean => {
    void plugins.value
    const current = teamMember.value
    const role = current?.role === 'editor' ? current.customRole : null
    const signature = role ? `${role.key}:${JSON.stringify(role.grants)}` : ''
    if (signature !== registered) {
      setCustomRoles(role ? [role] : [])
      registered = signature
    }
    return can(current ? { ...current, customRole: role?.key ?? null } : current, action)
  }
}
