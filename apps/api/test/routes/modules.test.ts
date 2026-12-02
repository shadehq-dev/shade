import { setModuleSwitch } from '@shadestack/core/testing'
import { Hono } from 'hono'
import { afterEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../src/http/env.ts'
import { onError } from '../../src/http/errors.ts'
import { moduleOn } from '../../src/http/middleware/modules.ts'

/* The routes of an switchable module answer 404 while an admin has it switched off (decision 0003 point 20.5). */
describe('moduleOn', () => {
  afterEach(() => setModuleSwitch([]))

  it('lets the group through while the feature is on, and answers NOT_FOUND once it is off, before the handler runs', async () => {
    let handled = 0
    const api = new Hono<AppEnv>().onError(onError).get('/webhooks', moduleOn('webhooks'), (c) => {
      handled++
      return c.json({ ok: true })
    })
    expect((await api.request('/webhooks')).status).toBe(200)
    setModuleSwitch(['webhooks'])
    const off = await api.request('/webhooks')
    expect(off.status).toBe(404)
    expect(handled).toBe(1)
    setModuleSwitch([])
    expect((await api.request('/webhooks')).status).toBe(200)
  })

  it('answers UNAVAILABLE (503) while the feature is paused, and works again once it is resumed (decision 0003 point 20.6)', async () => {
    let handled = 0
    const api = new Hono<AppEnv>().onError(onError).get('/webhooks', moduleOn('webhooks'), (c) => {
      handled++
      return c.json({ ok: true })
    })
    setModuleSwitch([], ['webhooks'])
    const paused = await api.request('/webhooks')
    expect(paused.status).toBe(503)
    expect(await paused.json()).toMatchObject({ error: { code: 'UNAVAILABLE', key: 'settings.errors.modulePaused', params: { module: 'webhooks' } } })
    expect(handled).toBe(0)
    setModuleSwitch([])
    expect((await api.request('/webhooks')).status).toBe(200)
  })
})
