/**
 * Says something was done, with **Undo** to take it back: for removals that lose nothing (an item out of a release, a
 * row out of a repeater, an image off a field, an error resolved), instead of asking first. A real deletion keeps its
 * confirm (`useConfirm`).
 */
export function useUndoToast() {
  const toast = useToast()
  const { t } = useI18n()
  return (title: string, undo: () => unknown) => toast.add({
    title,
    color: 'neutral',
    // Long enough to reach Undo (5 seconds is the default); hovering pauses it.
    duration: 10_000,
    actions: [{ label: t('common.actions.undo'), color: 'neutral', variant: 'outline', onClick: () => void undo() }]
  })
}
