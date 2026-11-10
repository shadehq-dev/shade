import { describe, expect, it, vi } from 'vitest'
import { fetchSiteAddress } from '../../src/integrations/site-address.ts'

describe('fetchSiteAddress', () => {
  it('reads the Site URL setting through the content API, with the token', async () => {
    const fetchFn = vi.fn(async () => Response.json({ settings: { siteUrl: 'https://example.org' } }))
    expect(await fetchSiteAddress('https://admin.test/', 'shd_x', fetchFn as unknown as typeof fetch)).toBe('https://example.org')
    expect(fetchFn).toHaveBeenCalledWith('https://admin.test/api/v1/content/site', { headers: { authorization: 'Bearer shd_x' } })
  })

  it('says what to check when SHADE refuses', async () => {
    const fetchFn = vi.fn(async () => new Response('', { status: 401 }))
    await expect(fetchSiteAddress('https://admin.test', undefined, fetchFn as unknown as typeof fetch)).rejects.toThrow(/401.*SHADE_API_TOKEN/)
  })
})
