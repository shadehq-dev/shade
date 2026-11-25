import type { Ref } from 'vue'

/** What the confirmation asks (as `useConfirm`'s props): the screen writes each text with its own `t('…')`. */
export interface ConfirmedActionAsk {
  title: string
  description?: string
  confirmLabel?: string
  danger?: boolean
}

export interface ConfirmedActionOptions<Subject> {
  /** The question for one subject, each text written out by the screen so the locales check sees its key. */
  confirm: (subject: Subject) => ConfirmedActionAsk
  /** The request, once confirmed. */
  request: (subject: Subject) => Promise<unknown>
  /** What shows after it, in the order: request, `refresh`, this toast: its title, or the title with a description. */
  done?: (subject: Subject) => string | { title: string, description?: string }
  /** The failure's title, as `useApiAction`'s `failed`: a translation key, or a function giving the text. */
  failed: string | (() => string)
  /** Loads the screen's data again after the request. */
  refresh?: () => unknown
  /** The busy flag, when the screen shares one. */
  busy?: Ref<boolean>
}

/**
 * The common answer to a list's "Delete", "Revoke" or "Reset" (review API 1): ask once in a modal, send the request,
 * load the list again and say it was done; a failure is shown as `useApiAction` shows it. Nothing is sent when the
 * question is declined. `run(subject)` gives true when it was done, false when it was declined or failed.
 *
 * ```ts
 * const { run: remove } = useConfirmedAction<Role>({
 *   confirm: role => ({ title: t('team.customRoles.deleteTitle', { name: role.name }), confirmLabel: t('common.actions.delete'), danger: true }),
 *   request: role => $fetch(`/api/roles/${role.key}`, { method: 'DELETE' }),
 *   done: role => t('team.customRoles.deleted', { name: role.name }),
 *   failed: () => t('team.customRoles.deleteFailed'),
 *   refresh
 * })
 * ```
 */
export function useConfirmedAction<Subject = void>(options: ConfirmedActionOptions<Subject>) {
  const confirm = useConfirm()
  const toast = useToast()
  const action = useApiAction(async (subject: Subject) => {
    await options.request(subject)
    await options.refresh?.()
    if (options.done) {
      const shown = options.done(subject)
      toast.add({ ...(typeof shown === 'string' ? { title: shown } : shown), color: 'success' })
    }
    return true
  }, { failed: options.failed, busy: options.busy })

  async function run(subject: Subject): Promise<boolean> {
    if (!await confirm(options.confirm(subject))) return false
    return (await action.run(subject)) === true
  }
  return { busy: action.busy, run }
}
