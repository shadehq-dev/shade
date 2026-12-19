import { toValue, type MaybeRefOrGetter } from 'vue'

/** The toasts of a copy, each a function giving the text so the screen writes its key out as `t('…')`. */
export interface CopyTexts {
  copied: () => string
  failed: () => string
}

/**
 * Copies a text (a secret shown once, a token) to the clipboard and says so; a browser that refuses it gets a warning.
 * `text` is the text or a ref or getter for it, read when copying.
 *
 * ```ts
 * const copySecret = useCopy(() => created.value?.secret, { copied: () => t('webhooks.copied'), failed: () => t('webhooks.copyFailed') })
 * ```
 */
export function useCopy(text: MaybeRefOrGetter<string | null | undefined>, texts: CopyTexts) {
  const toast = useToast()
  return async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(toValue(text) ?? '')
      toast.add({ title: texts.copied(), color: 'success' })
    } catch {
      toast.add({ title: texts.failed(), color: 'warning' })
    }
  }
}
