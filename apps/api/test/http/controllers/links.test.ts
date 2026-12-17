import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asModule } from '@shadestack/core/services'
import { issueLink, registerLinkPurpose, unregisterLinkPurposes } from '../../../../../shade/modules/business/codes/server/links.ts'
import { setInstalledModuleSwitch } from '../../../../../shade/kernel/modules/switch.ts'
import { createVault } from '../../../../../shade/kernel/vault.ts'
import type { createApp } from '../../../src/bootstrap/app.ts'
import { testApp } from '../../testing/app.ts'
import { systemContext } from '../../testing/auth.ts'
import { JSON_HEADERS as json } from '../../testing/http.ts'
import { testRedis, type TestRedis } from '../../testing/redis.ts'

/*
 * Signed links on the account API (decision 0002 point 21.8): SHADE's page (GET shows, its form POSTs) and the same data for
 * a frontend's own page (`/links/peek`, `/links/redeem`).
 */
describe('signed links on the account API', () => {
  let test: TestDatabase
  let api: ReturnType<typeof createApp>
  let token: string
  let used: number
  let redis: TestRedis

  beforeEach(async () => {
    test = await createTestDatabase()
    // The rate limits count in Redis.
    redis = testRedis()
    api = testApp(test.db, { plugins: 'none', redis: redis.connect('links') })
    used = 0
    setInstalledModuleSwitch(['bookings'], ['bookings'])
    registerLinkPurpose('bookings', 'booking-cancel', {
      view: async (_ctx, link) => link.left
        ? { status: 'open', language: 'en', title: 'Cancel booking', text: ['Cancel it?'], action: { button: 'Cancel' } }
        : { status: 'closed', language: 'en', title: 'Cancel booking', text: ['Cancelled already.'] },
      redeem: async (ctx, link) => {
        if (await link.use(ctx)) used++
        return { status: 'closed', language: 'en', title: 'Cancel booking', text: ['Cancelled.'] }
      }
    })
    // The runtime's vault, from the test environment's APP_SECRET (testing/runtime.ts).
    const ctx = asModule({ ...systemContext(test.db), vault: createVault('x'.repeat(32), 'shade:plugin-settings') }, 'bookings')
    token = (await issueLink(ctx, { purpose: 'booking-cancel', subject: 'b1', expiresInMs: 60 * 60_000 })).token
  })
  afterEach(async () => {
    unregisterLinkPurposes('bookings')
    setInstalledModuleSwitch([], [])
    await redis.close()
    await test.drop()
  })

  const query = () => `owner=bookings&purpose=booking-cancel&token=${encodeURIComponent(token)}`

  it('shows SHADE\'s page, whose form uses the link once', async () => {
    const page = await api.request(`/api/v1/account/links?${query()}`)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toMatch(/^default-src 'none'; style-src 'sha256-/)
    expect(page.headers.get('cache-control')).toBe('no-store')
    const html = await page.text()
    expect(html).toContain('<form method="post" action="links">')
    expect(html).toContain(`<input type="hidden" name="token" value="${token}">`)

    const form = { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: query() }
    expect(await (await api.request('/api/v1/account/links', form)).text()).toContain('Cancelled.')
    expect(used).toBe(1)
    await api.request('/api/v1/account/links', form)
    expect(used).toBe(1)
    // A link that does not work, or a body that is not the form: 404, the same page.
    expect((await api.request('/api/v1/account/links?owner=bookings&purpose=booking-cancel&token=wrong')).status).toBe(404)
    expect((await api.request('/api/v1/account/links', { method: 'POST', headers: json, body: '{}' })).status).toBe(404)
  })

  it('answers the same as data for a frontend\'s own page', async () => {
    const body = JSON.stringify({ owner: 'bookings', purpose: 'booking-cancel', token })
    const peek = await api.request('/api/v1/account/links/peek', { method: 'POST', headers: json, body })
    expect(peek.headers.get('cache-control')).toBe('no-store')
    expect(await peek.json()).toMatchObject({ status: 'open', title: 'Cancel booking', action: { button: 'Cancel' } })
    expect(await (await api.request('/api/v1/account/links/redeem', { method: 'POST', headers: json, body })).json()).toMatchObject({ status: 'closed', text: ['Cancelled.'] })
    expect(used).toBe(1)
    expect(await (await api.request('/api/v1/account/links/peek', { method: 'POST', headers: json, body: JSON.stringify({ owner: 'bookings', purpose: 'booking-cancel', token: 'wrong' }) })).json()).toMatchObject({ status: 'invalid' })
  })
})
