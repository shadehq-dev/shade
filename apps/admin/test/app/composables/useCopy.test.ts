import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const toasts: unknown[] = []
const written: string[] = []
let refuse = false
beforeEach(() => {
  toasts.length = 0
  written.length = 0
  refuse = false
  vi.stubGlobal('useToast', () => ({ add: (toast: unknown) => toasts.push(toast) }))
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async (text: string) => {
        if (refuse) throw new Error('denied')
        written.push(text)
      }
    }
  })
})
afterEach(() => vi.unstubAllGlobals())

const TEXTS = { copied: () => 'copied', failed: () => 'copy failed' }

describe('useCopy', () => {
  it('copies the text as it is when copying, and says so', async () => {
    const { useCopy } = await import('../../../app/composables/useCopy.ts')
    const secret = ref('one')
    const copy = useCopy(secret, TEXTS)
    secret.value = 'two'
    await copy()
    expect(written).toEqual(['two'])
    expect(toasts).toEqual([{ title: 'copied', color: 'success' }])
  })

  it('warns when the browser refuses', async () => {
    const { useCopy } = await import('../../../app/composables/useCopy.ts')
    refuse = true
    await useCopy(() => 'secret', TEXTS)()
    expect(written).toEqual([])
    expect(toasts).toEqual([{ title: 'copy failed', color: 'warning' }])
  })

  it('copies an empty text for a text that is not there', async () => {
    const { useCopy } = await import('../../../app/composables/useCopy.ts')
    await useCopy(() => undefined, TEXTS)()
    expect(written).toEqual([''])
  })
})
