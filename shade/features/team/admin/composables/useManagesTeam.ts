/**
 * Whether the signed-in editor's role manages others (plugin roles: a plugin role with `manages`): they then reach the
 * Team screen, which the API fills with only the members they manage. A convenience for the screens: the API decides.
 */
export function useManagesTeam() {
  const { user } = useSession()
  return computed(() => user.value?.role === 'editor' && (user.value.customRole?.manages?.length ?? 0) > 0)
}
