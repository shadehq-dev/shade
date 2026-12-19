import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'

// The composable uses the app's auto-imports: stand in for the ones it calls.
const state = new Map<string, ReturnType<typeof ref>>()
const member = ref<{ id: string } | null>(null)
const calls: { url: string, method: string, paths?: string[] }[] = []
let stored: Record<string, string[]> = {}
let readFails = false
const toasts: unknown[] = []

beforeEach(() => {
  state.clear()
  calls.length = 0
  stored = { a: ['/orders', '/media'], b: ['/contacts'] }
  readFails = false
  toasts.length = 0
  member.value = { id: 'a' }
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useState', (key: string, init: () => unknown) => {
    if (!state.has(key)) state.set(key, ref(init()))
    return state.get(key)
  })
  vi.stubGlobal('useSession', () => ({ teamMember: member }))
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useToast', () => ({ add: (toast: unknown) => toasts.push(toast) }))
  vi.stubGlobal('apiFormErrors', () => [])
  vi.stubGlobal('unshownIssueReasons', () => [])
  vi.stubGlobal('apiErrorMessage', () => 'failed')
  vi.stubGlobal('$fetch', async (url: string, options?: { method?: string, body?: { paths: string[] } }) => {
    const method = options?.method ?? 'GET'
    calls.push({ url, method, ...(options?.body ? { paths: options.body.paths } : {}) })
    if (method === 'GET') {
      if (readFails) throw new Error('offline')
      return { paths: stored[member.value!.id] }
    }
    stored[member.value!.id] = options!.body!.paths
    return { paths: options!.body!.paths }
  })
})
afterEach(() => vi.unstubAllGlobals())

async function pins() {
  const { useApiAction } = await import('../../../app/composables/useApiAction.ts')
  vi.stubGlobal('useApiAction', useApiAction)
  const { usePinnedPages } = await import('../../../app/composables/usePinnedPages.ts')
  return usePinnedPages()
}

describe('usePinnedPages', () => {
  it('reads the member’s own list once', async () => {
    const own = await pins()
    await own.load()
    await own.load()
    expect(own.paths.value).toEqual(['/orders', '/media'])
    expect(calls.filter(call => call.method === 'GET')).toHaveLength(1)
  })

  it('never shows or saves the last member’s pins to the next one when reading their own fails', async () => {
    const own = await pins()
    await own.load()
    member.value = { id: 'b' }
    readFails = true
    await expect(own.load()).rejects.toThrow('offline')
    expect(own.paths.value).toEqual([])
    // A pin click does not save an empty or foreign list over their stored one.
    expect(await own.toggle('/media', ['/media'])).toBe(false)
    expect(calls.filter(call => call.method === 'PUT')).toEqual([])
    expect(stored.b).toEqual(['/contacts'])
    readFails = false
    expect(await own.toggle('/media', ['/media', '/contacts'])).toBe(true)
    expect(stored.b).toEqual(['/contacts', '/media'])
  })

  it('lets hidden pins give up their place only when the list is full', async () => {
    const own = await pins()
    stored.a = ['/gone-1', '/gone-2', '/a', '/b', '/c', '/d', '/e', '/f']
    await own.load()
    const pinnable = ['/a', '/b', '/c', '/d', '/e', '/f', '/new']
    expect(own.hasRoom(pinnable)).toBe(true)
    expect(await own.toggle('/new', pinnable)).toBe(true)
    expect(stored.a).toEqual(['/a', '/b', '/c', '/d', '/e', '/f', '/new'])
    // With room left, nothing hidden is dropped.
    stored.a = ['/gone', '/a']
    own.paths.value = ['/gone', '/a']
    expect(await own.toggle('/b', pinnable)).toBe(true)
    expect(stored.a).toEqual(['/gone', '/a', '/b'])
    // Eight visible pins leave no room.
    own.paths.value = ['/a', '/b', '/c', '/d', '/e', '/f', '/g', '/h']
    expect(own.hasRoom(['/a', '/b', '/c', '/d', '/e', '/f', '/g', '/h', '/new'])).toBe(false)
  })
})
