import { setFeatureSwitch } from '@shadestack/core/plugins'
import { Hono } from 'hono'
import { afterEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../src/http/env.ts'
import { onError } from '../../src/http/errors.ts'
import { featureOn } from '../../src/http/middleware/features.ts'

/* The routes of an optional core feature answer 404 while an admin has it switched off (decision 0004 point 20.5). */
describe('featureOn', () => {
  afterEach(() => setFeatureSwitch([]))

  it('lets the group through while the feature is on, and answers NOT_FOUND once it is off, before the handler runs', async () => {
    let handled = 0
    const api = new Hono<AppEnv>().onError(onError).get('/webhooks', featureOn('webhooks'), (c) => {
      handled++
      return c.json({ ok: true })
    })
    expect((await api.request('/webhooks')).status).toBe(200)
    setFeatureSwitch(['webhooks'])
    const off = await api.request('/webhooks')
    expect(off.status).toBe(404)
    expect(handled).toBe(1)
    setFeatureSwitch([])
    expect((await api.request('/webhooks')).status).toBe(200)
  })

  it('answers UNAVAILABLE (503) while the feature is paused, and works again once it is resumed (decision 0004 point 20.6)', async () => {
    let handled = 0
    const api = new Hono<AppEnv>().onError(onError).get('/webhooks', featureOn('webhooks'), (c) => {
      handled++
      return c.json({ ok: true })
    })
    setFeatureSwitch([], ['webhooks'])
    const paused = await api.request('/webhooks')
    expect(paused.status).toBe(503)
    expect(await paused.json()).toMatchObject({ error: { code: 'UNAVAILABLE', key: 'settings.errors.featurePaused', params: { feature: 'webhooks' } } })
    expect(handled).toBe(0)
    setFeatureSwitch([])
    expect((await api.request('/webhooks')).status).toBe(200)
  })
})
