import { describe, expect, it, vi } from 'vitest'
import { visitorProjection } from '../src/visitor.ts'

describe('visitorProjection', () => {
  const session = (user: unknown) => vi.fn(async () => new Response(JSON.stringify({ account: user })))

  it('gives a deferred server island only the allowed fields it reads', async () => {
    const fetcher = session({ id: 'v1', name: 'Ada', email: 'ada@example.com', phone: '06' })
    const api = { SHADE_API_URL: 'https://admin.example' }
    expect(await visitorProjection(api, 'shade_account.session=x', ['name', 'phone'], fetcher as unknown as typeof fetch)).toEqual({ name: 'Ada' })
    expect(await visitorProjection(api, 'shade_account.session=x', ['*'], fetcher as unknown as typeof fetch)).toEqual({ name: 'Ada', email: 'ada@example.com' })
    expect(fetcher).toHaveBeenCalledWith('https://admin.example/api/v1/account/session', { headers: { cookie: 'shade_account.session=x' }, signal: expect.any(AbortSignal) })
  })

  it('sends SHADE only its own cookies, never the other cookies of the site', async () => {
    const fetcher = session({ name: 'Ada' })
    const api = { SHADE_API_URL: 'https://admin.example' }
    expect(await visitorProjection(api, 'a=1; shade_account.session=x;b=2; shade_account.data=y', ['name'], fetcher as unknown as typeof fetch)).toEqual({ name: 'Ada' })
    expect(fetcher).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ headers: { cookie: 'shade_account.session=x; shade_account.data=y' } }))
    // Only a cookie named so counts, not the words in another's value.
    expect(await visitorProjection(api, 'note=shade_account.session', ['name'], fetcher as unknown as typeof fetch)).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(1)
    await visitorProjection(api, '__Secure-shade_account.session_token=z; a=1', ['name'], fetcher as unknown as typeof fetch)
    expect(fetcher).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ headers: { cookie: '__Secure-shade_account.session_token=z' } }))
  })

  it('is nobody without a session, or when the API can\'t say', async () => {
    const api = { SHADE_API_URL: 'https://admin.example' }
    expect(await visitorProjection(api, '', ['name'])).toBeNull()
    const down = vi.fn(async () => {
      throw new Error('down')
    })
    expect(await visitorProjection(api, 'shade_account.session=x', ['name'], down as unknown as typeof fetch)).toBeNull()
    expect(await visitorProjection(api, 'shade_account.session=x', ['name'], session(null) as unknown as typeof fetch)).toBeNull()
  })

  it('is nobody when the API does not answer in time', async () => {
    vi.useFakeTimers()
    try {
      const hanging = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      }))
      const projection = visitorProjection({ SHADE_API_URL: 'https://admin.example' }, 'shade_account.session=x', ['name'], hanging as unknown as typeof fetch)
      await vi.advanceTimersByTimeAsync(3000)
      expect(await projection).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
