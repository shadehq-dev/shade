import { describe, expect, it, vi } from 'vitest'
import { visitorProjection } from '../src/visitor.ts'

describe('visitorProjection', () => {
  const session = (user: unknown) => vi.fn(async () => new Response(JSON.stringify({ user })))

  it('gives a deferred server island only the allowed fields it reads', async () => {
    const fetcher = session({ id: 'v1', name: 'Ada', email: 'ada@example.com', phone: '06' })
    const api = { SHADE_API_URL: 'https://admin.example' }
    expect(await visitorProjection(api, 'shade_user.session=x', ['name', 'phone'], fetcher as unknown as typeof fetch)).toEqual({ name: 'Ada' })
    expect(await visitorProjection(api, 'shade_user.session=x', ['*'], fetcher as unknown as typeof fetch)).toEqual({ name: 'Ada', email: 'ada@example.com' })
    expect(fetcher).toHaveBeenCalledWith('https://admin.example/api/v1/user/auth/get-session', { headers: { cookie: 'shade_user.session=x' } })
  })

  it('is nobody without a session, or when the API can\'t say', async () => {
    const api = { SHADE_API_URL: 'https://admin.example' }
    expect(await visitorProjection(api, '', ['name'])).toBeNull()
    const down = vi.fn(async () => {
      throw new Error('down')
    })
    expect(await visitorProjection(api, 'shade_user.session=x', ['name'], down as unknown as typeof fetch)).toBeNull()
    expect(await visitorProjection(api, 'shade_user.session=x', ['name'], session(null) as unknown as typeof fetch)).toBeNull()
  })
})
