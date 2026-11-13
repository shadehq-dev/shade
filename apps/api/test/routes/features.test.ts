import { setFeatureSwitch } from '@shadestack/core/plugins'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import type { AppEnv } from '../../src/http/env.ts'
import { onError } from '../../src/http/errors.ts'
import { featureOn } from '../../src/http/middleware/features.ts'
import { testRuntime } from '../testing/runtime.ts'

/* The routes of an optional core feature answer 404 while an admin has it switched off (decision 0004 point 20.5). */
describe('featureOn', () => {
  afterEach(() => setFeatureSwitch([]))

  it('lets the group through while the feature is on, and answers NOT_FOUND once it is off, before the handler runs', async () => {
    let handled = 0
    const api = new Hono<AppEnv>().onError(onError).get('/forms', featureOn('forms'), (c) => {
      handled++
      return c.json({ ok: true })
    })
    expect((await api.request('/forms')).status).toBe(200)
    setFeatureSwitch(['forms'])
    const off = await api.request('/forms')
    expect(off.status).toBe(404)
    expect(handled).toBe(1)
    setFeatureSwitch([])
    expect((await api.request('/forms')).status).toBe(200)
  })

  it('answers UNAVAILABLE (503) while the feature is paused, and works again once it is resumed (decision 0004 point 20.6)', async () => {
    let handled = 0
    const api = new Hono<AppEnv>().onError(onError).get('/forms', featureOn('forms'), (c) => {
      handled++
      return c.json({ ok: true })
    })
    setFeatureSwitch([], ['forms'])
    const paused = await api.request('/forms')
    expect(paused.status).toBe(503)
    expect(await paused.json()).toMatchObject({ error: { code: 'UNAVAILABLE', key: 'settings.errors.featurePaused', params: { feature: 'forms' } } })
    expect(handled).toBe(0)
    setFeatureSwitch([])
    expect((await api.request('/forms')).status).toBe(200)
  })
})

describe.skipIf(!TEST_DATABASE_URL)('the routes of an optional feature, in the real app', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    setFeatureSwitch([])
    await test.drop()
  })

  function app() {
    const runtime = testRuntime()
    Object.assign(runtime, { db: test.db, siteOrigin: async () => 'https://www.example.test', plugins: async () => ({ plugins: [], routes: new Map(), schedules: [] }) })
    return createApp(runtime)
  }
  const asVisitor = { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'origin': 'https://www.example.test' } }

  it('answers 404 on the form submit route and the payment webhook while forms and payments are off, and not otherwise', async () => {
    const api = app()
    const submit = () => api.request('/api/v1/user/forms/00000000-0000-4000-8000-000000000001/submit', asVisitor)
    const webhook = () => api.request('/api/v1/user/payments/webhook', { ...asVisitor, headers: { 'content-type': 'application/x-www-form-urlencoded', 'origin': 'https://www.example.test' }, body: 'id=tr_1' })
    const before = [(await submit()).status, (await webhook()).status]
    setFeatureSwitch(['forms', 'payments'])
    const off = await submit()
    expect(off.status).toBe(404)
    expect(await off.json()).toMatchObject({ error: { code: 'NOT_FOUND', key: 'settings.errors.featureOff', params: { feature: 'forms' } } })
    expect((await webhook()).status).toBe(404)
    setFeatureSwitch([])
    expect([(await submit()).status, (await webhook()).status]).toEqual(before)
  })

  it('answers 503 on the form submit route and the payment webhook while they are paused', async () => {
    const api = app()
    setFeatureSwitch([], ['forms', 'payments'])
    const paused = await api.request('/api/v1/user/forms/00000000-0000-4000-8000-000000000001/submit', asVisitor)
    expect(paused.status).toBe(503)
    expect(await paused.json()).toMatchObject({ error: { code: 'UNAVAILABLE', key: 'settings.errors.featurePaused' } })
    expect((await api.request('/api/v1/user/payments/webhook', { ...asVisitor, headers: { 'content-type': 'application/x-www-form-urlencoded', 'origin': 'https://www.example.test' }, body: 'id=tr_1' })).status).toBe(503)
  })
})
