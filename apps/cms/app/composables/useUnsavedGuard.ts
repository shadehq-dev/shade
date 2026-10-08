import type { Ref } from 'vue'

/**
 * Protects unsaved edits: asks before leaving the route, and lets the browser warn before closing the tab or
 * reloading while `dirty` is true.
 */
export function useUnsavedGuard(dirty: Ref<boolean>) {
  const confirm = useConfirm()

  onBeforeRouteLeave(async () => {
    if (!dirty.value) return true
    return await confirm({
      title: 'Leave without saving?',
      description: 'Your changes since the last save will be lost.',
      confirmLabel: 'Leave',
      danger: true
    })
  })

  useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => {
    if (dirty.value) event.preventDefault()
  })
}
