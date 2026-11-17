import { roleView } from '../../../../kernel/permissions.ts'

/**
 * Whether the signed-in editor's role manages others (plugin roles: a plugin role whose `team.roles.give` names roles,
 * decision 0050 point 3): they then reach the Team screen, which the API fills with only the members they manage. A
 * convenience for the screens: the API decides.
 */
export function useManagesTeam() {
  const { user } = useSession()
  return computed(() => user.value?.role === 'editor' && roleView(user.value.customRole?.grants ?? []).gives.length > 0)
}
