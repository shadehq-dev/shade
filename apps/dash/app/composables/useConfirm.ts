import ConfirmModal from '~/components/ConfirmModal.vue'

/**
 * Asks a yes/no question in a modal; resolves to `true` when confirmed.
 *
 * ```ts
 * const confirm = useConfirm()
 * if (await confirm({ title: 'Delete page?', danger: true, confirmLabel: 'Delete' })) …
 * ```
 */
export function useConfirm() {
  const modal = useOverlay().create(ConfirmModal)
  return async (props: { title: string, description?: string, confirmLabel?: string, cancelLabel?: string, danger?: boolean }): Promise<boolean> => {
    const answer = await modal.open(props).result
    return answer === true
  }
}
