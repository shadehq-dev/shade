import { ref, toValue, type MaybeRefOrGetter } from 'vue'

type Factor = { code: string } | { passkey: Record<string, unknown> }

/**
 * Signing in again for a sensitive step (an approval, a copy of the data): the second factor is the code typed or a
 * passkey. `secondFactor()` gives what the API takes (`{ code }` or `{ passkey }`), asking `optionsUrl` for a fresh
 * challenge first when it is a passkey; null when the person cancelled or the browser has none (`failed`, a key or a function giving the text,
 * is then shown as an error toast). `method` and `code` are the form's fields; `optionsUrl` may be a ref or a getter.
 */
export function useSecondFactor(optionsUrl: MaybeRefOrGetter<string>, failed: string | (() => string)) {
  const { t } = useI18n()
  const toast = useToast()
  const passkeys = usePasskeyAssertion()
  const method = ref<'code' | 'passkey'>('code')
  const code = ref('')

  async function secondFactor(): Promise<Factor | null> {
    if (method.value === 'code') return { code: code.value.trim() }
    const options = await $fetch<Parameters<typeof passkeys.assert>[0]>(toValue(optionsUrl), { method: 'POST' })
    const assertion = await passkeys.assert(options)
    if (!assertion) {
      toast.add({ title: typeof failed === 'string' ? t(failed) : failed(), color: 'error' })
      return null
    }
    return { passkey: assertion }
  }

  return { method, code, secondFactor }
}
