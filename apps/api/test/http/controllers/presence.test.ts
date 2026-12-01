import { roleGrants, setFeatureSwitch } from '@shadestack/core/testing'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../../../../shade/test/testing/fixtures/plugins/entry-probe/testing.ts'
import { createCustomRole, createEntry, createTeamMember } from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../../src/bootstrap/app.ts'
import { testApp, testRuntimeOn } from '../../testing/app.ts'
import { signInTeam, systemContext } from '../../testing/auth.ts'
import { JSON_HEADERS as json } from '../../testing/http.ts'
import { testRedis, type TestRedis } from '../../testing/redis.ts'

/*
 * Who else has an entry open (decision 0014 point 11, KA2): the editors' heartbeats and streams, on two containers that
 * share one Redis (the test Redis), as two team members' browsers would reach them behind a load balancer.
 */
describe('who else has an entry open, over the API', () => {
  const ADMIN = 'https://admin.example.test'
  let test: TestDatabase
  let redis: TestRedis
  let one: ReturnType<typeof createApp>
  let two: ReturnType<typeof createApp>
  let post: string
  let address = 0
  const cookies: Record<string, string> = {}

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    setFeatureSwitch([])
    redis = testRedis()
    const options = { env: { SHADE_API_URL: ADMIN }, plugins: 'none' as const, frontendOrigins: [], adminFrames: [], teamAuth: ADMIN }
    one = testApp(test.db, { ...options, redis: redis.connect('one') })
    two = testApp(test.db, { ...options, redis: redis.connect('two') })
    const system = systemContext(test.db)
    await createCustomRole(system, { key: 'pages-only', name: 'Pages only', grants: roleGrants({ actions: ['collections.entry-probe-pages.read'] }) })
    await createTeamMember(system, { email: 'anna@example.test', name: 'Anna', role: 'editor', password: 'een-lang-genoeg-wachtwoord' })
    await createTeamMember(system, { email: 'bram@example.test', name: 'Bram', role: 'editor', password: 'een-lang-genoeg-wachtwoord' })
    await createTeamMember(system, { email: 'cas@example.test', name: 'Cas', role: 'editor', customRole: 'pages-only', password: 'een-lang-genoeg-wachtwoord' })
    for (const name of ['anna', 'bram', 'cas']) cookies[name] = await signInTeam((path, init) => send(one, path, init), `${name}@example.test`)
    post = (await createEntry(system, POSTS, { data: { title: 'Nieuws' } })).id
  })
  afterEach(async () => {
    setFeatureSwitch([])
    await redis.close()
    await test.drop()
  })

  function send(api: ReturnType<typeof createApp>, path: string, init: { method?: string, headers?: Record<string, string>, body?: string } = {}) {
    return Promise.resolve(api.request(path, { ...init, headers: { 'origin': ADMIN, 'x-forwarded-for': `2001:db8:${(++address).toString(16)}::1`, ...init.headers } }))
  }
  const path = (id = post) => `/api/collections/${POSTS}/${id}/presence`
  const as = (who: string) => ({ cookie: cookies[who]! })
  const beat = (api: ReturnType<typeof createApp>, who: string) => send(api, path(), { method: 'POST', headers: as(who) })
  const listen = async (api: ReturnType<typeof createApp>, who: string) => {
    const response = await send(api, path(), { headers: { ...as(who), accept: 'text/event-stream' } })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    return response.body!.getReader()
  }

  /** The events read until one named `name` came (or the stream ended), and whether it ended. */
  async function until(reader: ReadableStreamDefaultReader<Uint8Array>, name: string): Promise<{ text: string, ended: boolean }> {
    let text = ''
    const decoder = new TextDecoder()
    while (!text.includes(`event: ${name}`)) {
      const { value, done } = await reader.read()
      if (done) return { text, ended: true }
      text += decoder.decode(value)
    }
    return { text, ended: false }
  }
  /** The data of the last event named `name` in `text`. */
  const last = (text: string, name: string) => JSON.parse(text.split(`event: ${name}\ndata: `).at(-1)!.split('\n')[0]!) as unknown

  it('streams who else has the entry open and their saves, by name, from another container', async () => {
    const reader = await listen(one, 'anna')
    expect(last((await until(reader, 'presence')).text, 'presence')).toEqual({ others: [] })
    // Anna's own heartbeat is not news to her.
    expect((await beat(one, 'anna')).status).toBe(204)
    // Bram opens it on the other container.
    expect((await beat(two, 'bram')).status).toBe(204)
    expect(last((await until(reader, 'presence')).text, 'presence')).toEqual({ others: [{ id: expect.any(String), name: 'Bram' }] })
    // Bram sees Anna, without a stream too.
    expect(await (await send(two, path(), { headers: as('bram') })).json()).toEqual({ others: [{ id: expect.any(String), name: 'Anna' }] })
    // Bram saves on the other container: Anna hears it at once, with his name.
    const entry = await (await send(two, `/api/collections/${POSTS}/${post}`, { headers: as('bram') })).json() as { data: Record<string, unknown>, meta: { latestVersionId: string } }
    const saved = await send(two, `/api/collections/${POSTS}/${post}`, { method: 'PUT', headers: { ...json, ...as('bram') }, body: JSON.stringify({ data: { ...entry.data, title: 'Nieuws, bijgewerkt' }, baseVersionId: entry.meta.latestVersionId }) })
    expect(saved.status).toBe(200)
    expect(last((await until(reader, 'saved')).text, 'saved')).toEqual({ by: 'Bram' })
    // Bram closes it: gone at once.
    expect((await send(two, path(), { method: 'DELETE', headers: as('bram') })).status).toBe(204)
    expect(last((await until(reader, 'presence')).text, 'presence')).toEqual({ others: [] })
    await reader.cancel()
  })

  it('takes streams during the drain and refuses them, marked, once the listener has closed', async () => {
    const runtime = testRuntimeOn(test.db, { env: { SHADE_API_URL: ADMIN }, plugins: 'none', frontendOrigins: [], adminFrames: [], teamAuth: ADMIN, redis: redis.connect('three') })
    const draining = createApp(runtime)
    runtime.lifecycle.stopping = true
    const during = await send(draining, path(), { headers: { ...as('anna'), accept: 'text/event-stream' } })
    expect(during.status).toBe(200)
    await during.body!.cancel()
    runtime.lifecycle.closed = true
    const after = await send(draining, path(), { headers: { ...as('anna'), accept: 'text/event-stream' } })
    expect(after.status).toBe(503)
    expect(after.headers.get('x-shade-unready')).toBe('stopping')
  })

  it('ends the stream once its session has ended', async () => {
    const reader = await listen(one, 'anna')
    await until(reader, 'presence')
    expect((await send(one, '/api/auth/logout', { method: 'POST', headers: { ...json, ...as('anna') }, body: '{}' })).ok).toBe(true)
    // The next news makes the stream check again: the session is gone, so it ends.
    await beat(two, 'bram')
    expect((await until(reader, 'presence')).ended).toBe(true)
    expect((await send(one, path(), { headers: as('anna') })).status).toBe(401)
  })

  it('shows nothing to whoever may not read the collection, nobody signed in, a token or another site', async () => {
    await beat(two, 'bram')
    expect((await send(one, path(), { headers: as('cas') })).status).toBe(403)
    expect((await beat(one, 'cas')).status).toBe(403)
    expect((await send(one, path(), { headers: { ...as('cas'), accept: 'text/event-stream' } })).status).toBe(403)
    expect((await send(one, path())).status).toBe(401)
    expect((await send(one, path(), { headers: { ...as('anna'), authorization: 'Bearer shd_an-automation-token' } })).status).toBe(401)
    expect((await send(one, path(), { method: 'POST', headers: { ...as('anna'), origin: 'https://elsewhere.example' } })).status).toBe(403)
    expect((await send(one, path('6f1d8f4e-1111-4222-8333-444455556666'), { headers: as('anna') })).status).toBe(404)
  })

  it('takes 30 heartbeats a minute per account', async () => {
    for (let index = 0; index < 30; index++) expect((await beat(one, 'anna')).status).toBe(204)
    expect((await beat(two, 'anna')).status).toBe(429)
    expect((await beat(one, 'bram')).status).toBe(204)
  })

  it('is not there while an admin has the realtime feature switched off', async () => {
    setFeatureSwitch(['realtime'])
    expect((await beat(one, 'anna')).status).toBe(404)
    expect((await send(one, path(), { headers: as('anna') })).status).toBe(404)
  })
})
