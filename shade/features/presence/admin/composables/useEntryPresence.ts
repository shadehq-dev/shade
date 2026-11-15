import type { Ref } from 'vue'
import { PRESENCE_HEARTBEAT_MS, type PresentMember } from '../../shared/presence.ts'

/*
 * Who else has the entry open, for the entry editor (decision 0010 point 24). While the editor has an entry open, and
 * its tab is visible, it says so every `PRESENCE_HEARTBEAT_MS` (a hidden tab stops, and is forgotten within about 20
 * seconds); it listens to the entry's stream for the others who have it open (`others`) and for a save another
 * member made (`savedBy`: their name, null when the API doesn't know it); it says goodbye when it closes. A refused
 * heartbeat (signed out, no longer allowed, the realtime feature switched off) stops all of it.
 */
export function useEntryPresence(slug: string, entryId: Ref<string | null>) {
  const others = ref<PresentMember[]>([])
  /** Undefined: no save by someone else since this was loaded (`dismissSaved`). */
  const savedBy = ref<string | null | undefined>(undefined)
  let stop = () => {}

  const pathOf = (id: string) => `/api/collections/${slug}/${encodeURIComponent(id)}/presence`

  function start(id: string) {
    const path = pathOf(id)
    let stopped = false
    const source = new EventSource(path)
    source.addEventListener('presence', (event) => {
      others.value = (JSON.parse((event as MessageEvent<string>).data) as { others: PresentMember[] }).others
    })
    source.addEventListener('saved', (event) => {
      savedBy.value = (JSON.parse((event as MessageEvent<string>).data) as { by: string | null }).by
    })
    const end = () => {
      if (stopped) return
      stopped = true
      clearInterval(timer)
      source.close()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', leave)
      others.value = []
    }
    const beat = () => {
      if (document.visibilityState === 'visible') $fetch(path, { method: 'POST' }).catch(end)
    }
    const onVisibility = () => beat()
    // Goodbye, also while the page is going away (`keepalive`): the others see at once that it closed.
    function leave() {
      void fetch(path, { method: 'DELETE', keepalive: true }).catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', leave)
    beat()
    const timer = setInterval(beat, PRESENCE_HEARTBEAT_MS)
    stop = () => {
      const open = !stopped
      end()
      if (open) leave()
    }
  }

  watch(entryId, (id) => {
    stop()
    stop = () => {}
    others.value = []
    savedBy.value = undefined
    if (id && import.meta.client) start(id)
  }, { immediate: true })
  onBeforeUnmount(() => stop())

  return {
    others,
    savedBy,
    /** After a reload (or the editor's own save on top of theirs): the notice goes. */
    dismissSaved: () => {
      savedBy.value = undefined
    }
  }
}
