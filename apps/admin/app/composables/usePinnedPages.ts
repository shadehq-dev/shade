import { MAX_PINNED_PAGES, type PinnedPages } from '@shadestack/core/schema'

/**
 * The pages the signed-in team member pinned under the Inbox (their own list, saved at `/api/me/pinned-pages`): loaded
 * once per session, and the sidebar is built from it. Pinning or unpinning shows at once and is put back when the save
 * fails.
 */
export function usePinnedPages() {
  const paths = useState<string[]>('pinned-pages', () => [])
  const forMember = useState<string | null>('pinned-pages:member', () => null)
  const { teamMember } = useSession()

  const save = useApiAction(async (next: string[]) => {
    const before = paths.value
    paths.value = next
    try {
      paths.value = (await $fetch<PinnedPages>('/api/me/pinned-pages', { method: 'PUT', body: { paths: next } })).paths
    } catch (error) {
      paths.value = before
      throw error
    }
    return true
  }, { failed: 'app.pins.failed' })

  async function load() {
    if (forMember.value === (teamMember.value?.id ?? null) && forMember.value) return
    paths.value = (await $fetch<PinnedPages>('/api/me/pinned-pages')).paths
    forMember.value = teamMember.value?.id ?? null
  }

  const isPinned = (path: string) => paths.value.includes(path)
  /** Whether another page can be pinned. */
  const hasRoom = computed(() => paths.value.length < MAX_PINNED_PAGES)
  /** Pins the page (at the end) or unpins it; answers whether it was saved. */
  const toggle = async (path: string): Promise<boolean> =>
    (await save.run(isPinned(path) ? paths.value.filter(item => item !== path) : [...paths.value, path])) !== undefined

  return { paths, load, isPinned, hasRoom, toggle, busy: save.busy }
}
