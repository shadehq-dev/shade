import { setFeatureSwitch } from '@shadestack/core/plugins'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../src/http/env.ts'
import { onError } from '../../src/http/errors.ts'
import { featureOn } from '../../src/http/middleware/features.ts'
import { testApp } from '../testing/app.ts'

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

describe('the routes of an optional feature, in the real app', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    setFeatureSwitch([])
    await test.drop()
  })

  function app() {
    return testApp(test.db, { plugins: 'none' })
  }
  const asVisitor = { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'origin': 'https://www.example.test' } }

  it('answers 404 on the payment webhook while payments are off, and not otherwise', async () => {
    const api = app()
    const webhook = () => api.request('/api/v1/user/payments/webhook', { ...asVisitor, headers: { 'content-type': 'application/x-www-form-urlencoded', 'origin': 'https://www.example.test' }, body: 'id=tr_1' })
    const before = (await webhook()).status
    setFeatureSwitch(['payments'])
    const off = await webhook()
    expect(off.status).toBe(404)
    expect(await off.json()).toMatchObject({ error: { code: 'NOT_FOUND', key: 'settings.errors.featureOff', params: { feature: 'payments' } } })
    setFeatureSwitch([])
    expect((await webhook()).status).toBe(before)
  })

  it('answers 503 on the payment webhook while payments are paused', async () => {
    const api = app()
    setFeatureSwitch([], ['payments'])
    const paused = await api.request('/api/v1/user/payments/webhook', { ...asVisitor, headers: { 'content-type': 'application/x-www-form-urlencoded', 'origin': 'https://www.example.test' }, body: 'id=tr_1' })
    expect(paused.status).toBe(503)
    expect(await paused.json()).toMatchObject({ error: { code: 'UNAVAILABLE', key: 'settings.errors.featurePaused' } })
  })
})
