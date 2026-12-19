import type { Ref } from 'vue'

export interface ApiActionOptions {
  /** The failure's title: a translation key, or a function giving the text (for a key with parameters). */
  failed: string | (() => string)
  /** A form whose fields show the API's VALIDATION issues; without issues for its fields the failure is a toast. */
  form?: Ref<{ setErrors: (errors: ReturnType<typeof apiFormErrors>) => void, getErrors?: () => { name?: string }[], clear?: () => void } | null | undefined>
  /** Field labels by issue path: a reason that maps to no field of the form is listed in the toast under its label (default: the path). */
  labels?: Record<string, string>
  /** The busy flag, when several actions share one (one Save button for two requests); a new one by default. */
  busy?: Ref<boolean>
}

export interface ApiAction<A extends unknown[], R> {
  /** True while the action runs: for a button's `loading`. */
  busy: Ref<boolean>
  /** Runs the action; its result, or undefined when it failed (the failure is already shown). */
  run: (...args: A) => Promise<R | undefined>
}

/**
 * One request from a screen (review API 1): busy while it runs, and a failure shown the same way everywhere, as a toast
 * with the API's message (`apiErrorMessage`), or on the form's fields when the API named them. What happens on
 * success (a toast, loading again, closing) is the action's own. It runs once at a time: a call while it runs gets the
 * running call's result.
 */
export function useApiAction<A extends unknown[], R>(action: (...args: A) => Promise<R>, options: ApiActionOptions): ApiAction<A, R> {
  const { t } = useI18n()
  const toast = useToast()
  const busy = options.busy ?? ref(false)

  async function execute(...args: A): Promise<R | undefined> {
    busy.value = true
    // What an earlier refusal put on the fields goes before the next try.
    options.form?.value?.clear?.()
    try {
      return await action(...args)
    } catch (error) {
      const form = options.form?.value
      const named = apiFormErrors(error)
      if (named.length) form?.setErrors(named)
      // What no field of the form shows is said in the toast, with its reason.
      const reasons = unshownIssueReasons(error, form, options.labels)
      if (!named.length || reasons.length) {
        toast.add({
          title: typeof options.failed === 'string' ? t(options.failed) : options.failed(),
          description: reasons.length ? reasons.join('; ') : apiErrorMessage(error),
          color: 'error'
        })
      }
      return undefined
    } finally {
      busy.value = false
    }
  }
  // One run at a time: a second call (a double click) while one runs gets that run's result and does not start another.
  let running: Promise<R | undefined> | null = null
  function run(...args: A): Promise<R | undefined> {
    running ??= execute(...args).finally(() => {
      running = null
    })
    return running
  }
  return { busy, run }
}
