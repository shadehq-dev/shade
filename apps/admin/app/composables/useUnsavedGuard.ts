import type { Ref } from 'vue'

/**
 * Protects unsaved edits: asks before leaving the route, and lets the browser warn before closing the tab or
 * reloading while `dirty` is true.
 */
export function useUnsavedGuard(dirty: Ref<boolean>) {
  const confirm = useConfirm()
  const { t } = useI18n()

  onBeforeRouteLeave(async () => {
    if (!dirty.value) return true
    return await confirm({
      title: t('app.unsaved.title'),
      description: t('app.unsaved.description'),
      confirmLabel: t('app.unsaved.discard'),
      cancelLabel: t('app.unsaved.keepEditing'),
      danger: true
    })
  })

  useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => {
    if (dirty.value) event.preventDefault()
  })
}
