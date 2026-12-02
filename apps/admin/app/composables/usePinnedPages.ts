import { MAX_PINNED_PAGES, type PinnedPages } from '@shadestack/core/schema'

/**
 * The pages the signed-in team member pinned under the Inbox (their own list, saved at `/api/me/pinned-pages`): loaded
 * once per session, and the sidebar is built from it. Pinning or unpinning shows at once and is put back when the save
 * fails. Another member signing in in the same tab starts from an empty list, never the last member's, and nothing is
 * saved until their own list has been read.
 */
export function usePinnedPages() {
  const paths = useState<string[]>('pinned-pages', () => [])
  /** Whose list `paths` is, once set; and whose list was actually read from the API. */
  const forMember = useState<string | null>('pinned-pages:member', () => null)
  const loadedFor = useState<string | null>('pinned-pages:loaded', () => null)
  const { teamMember } = useSession()

  async function load() {
    const id = teamMember.value?.id ?? null
    if (forMember.value !== id) {
      paths.value = []
      forMember.value = id
      loadedFor.value = null
    }
    if (!id || loadedFor.value === id) return
    const read = (await $fetch<PinnedPages>('/api/me/pinned-pages')).paths
    // A member who signed in meanwhile has their own list to read.
    if (forMember.value !== id) return
    paths.value = read
    loadedFor.value = id
  }

  const save = useApiAction(async (change: (current: string[]) => string[]) => {
    await load()
    if (!loadedFor.value) throw new Error('Pinned pages were not loaded')
    const before = paths.value
    paths.value = change(before)
    try {
      paths.value = (await $fetch<PinnedPages>('/api/me/pinned-pages', { method: 'PUT', body: { paths: paths.value } })).paths
    } catch (error) {
      paths.value = before
      throw error
    }
    return true
  }, { failed: 'app.pins.failed' })

  const isPinned = (path: string) => paths.value.includes(path)
  /** The pinned pages that lead somewhere now (`pinnable`): a pin to a page nobody can open takes no room. */
  const visible = (pinnable: readonly string[]) => paths.value.filter(path => pinnable.includes(path))
  /** Whether another page can be pinned. */
  const hasRoom = (pinnable: readonly string[]) => visible(pinnable).length < MAX_PINNED_PAGES
  /**
   * Pins the page (at the end) or unpins it; answers whether it was saved. When the list is full of pins, some hidden,
   * the hidden ones give up their place to the new pin.
   */
  const toggle = async (path: string, pinnable: readonly string[]): Promise<boolean> =>
    (await save.run(current => current.includes(path)
      ? current.filter(item => item !== path)
      : [...(current.length >= MAX_PINNED_PAGES ? current.filter(item => pinnable.includes(item)) : current), path])) !== undefined

  return { paths, load, isPinned, hasRoom, toggle, busy: save.busy }
}
