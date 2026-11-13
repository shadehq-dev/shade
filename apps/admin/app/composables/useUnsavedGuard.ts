import type { Ref } from 'vue'

/**
 * Protects unsaved edits: asks before leaving the route, or moving to another page of the same route (entry 1 to entry 2,
 * one plugin page to another: vue-router runs no leave guard for those), and lets the browser warn before closing the
 * tab or reloading while `dirty` is true. A change of query or hash only (the language switch, a tab, an anchor) stays
 * on the same page and is no question.
 */
export function useUnsavedGuard(dirty: Ref<boolean>) {
  const confirm = useConfirm()
  const { t } = useI18n()

  async function allowed(): Promise<boolean> {
    if (!dirty.value) return true
    return await confirm({
      title: t('app.unsaved.title'),
      description: t('app.unsaved.description'),
      confirmLabel: t('app.unsaved.discard'),
      cancelLabel: t('app.unsaved.keepEditing'),
      danger: true
    })
  }

  onBeforeRouteLeave(allowed)
  onBeforeRouteUpdate(async (to, from) => to.path === from.path || await allowed())

  useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => {
    if (dirty.value) event.preventDefault()
  })
}
