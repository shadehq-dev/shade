import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import {
  createCustomRole,
  customRoleOf,
  latestRestartRequest,
  manualClock,
  requestRestart,
  resetPermissions,
  SAFETY_REREAD_MS,
  setCustomRoles,
  setFeature,
  setPluginEnabled,
  SYSTEM_ACTOR_ID,
  updateSettings,
  log,
  trace,
  type ManualClock,
  type ServiceContext
} from '@shadestack/core/services'
import { definePlugin, isFeatureOn, isPluginOn, loadPlugins, setFeatureSwitch, setPluginSwitch } from '@shadestack/core/plugins'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/tables'
import { roleGrants } from '@shadestack/core/permissions'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { followRestartRequests } from '../../src/bootstrap/restart.ts'
import { UNTRUSTED_SWITCH_REREAD_MS, type Runtime } from '../../src/bootstrap/runtime.ts'
import { createRedisPorts, type RedisPorts } from '../../src/redis/driver.ts'
import { memoryRedis } from '../testing/redis.ts'
import { testRuntime } from '../testing/runtime.ts'

/*
 * Messages replacing polling (decision 0003 point 3; plugin platform design §4.7, §8): what one container changes
 * reaches the others at once, through Redis, and each re-reads it from Postgres. Two runtimes stand for two containers
 * of one instance, on one test database. On the test Redis (SHADE_TEST_REDIS_URL, this slot's database), each case
 * with a prefix of its own (here, beside the driver: the test cuts a connection with a Redis client of its own); the lost message and the 60-second safety re-read on the memory ports, with a test clock.
 */

const REDIS_URL = process.env.SHADE_TEST_REDIS_URL
const SITE = 'https://www.new-site.example'

/** Lets `check` pass within a second or two (what arrives through Redis), far below the 60-second re-read. */
async function eventually(check: () => void | Promise<void>, timeoutMs = 2000): Promise<void> {
  const until = Date.now() + timeoutMs
  for (;;) {
    try {
      await check()
      return
    } catch (error) {
      if (Date.now() > until) throw error
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }
}

/** The ports in memory as the runtime takes Redis's. */
const inMemory = (clock: ManualClock) => {
  const redis = memoryRedis(clock)
  return { ports: redis.ports, redis }
}

/** A container: a runtime on the test database, with the given Redis. */
function container(test: TestDatabase, redis: RedisPorts, clock?: ManualClock): Runtime {
  const runtime = testRuntime({}, { redis, ...(clock ? { clock } : {}) })
  return Object.assign(runtime, { db: test.db })
}

/** An admin's request on `runtime`'s container: its database and its messages. */
const adminOn = (runtime: Runtime): ServiceContext => ({
  db: runtime.db,
  actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Test' },
  via: 'admin',
  get files(): never {
    throw new Error('unused')
  },
  rebuild: { request: () => {}, flush: async () => {} },
  log,
  trace,
  messages: runtime.redis.ports.messages
})

/** The same request, with its message lost (no messages port). */
const lost = (ctx: ServiceContext): ServiceContext => Object.create(ctx, { messages: { value: undefined } }) as ServiceContext

/**
 * The same request, with what it announces held back until `send()` publishes it on the same Redis, in order. A test
 * that undoes a change in this process's memory (two containers share it here) does so before the message can arrive.
 */
function holdingMessages(ctx: ServiceContext) {
  const messages = ctx.messages!
  const held: Parameters<typeof messages.publish>[] = []
  const holding = {
    publish: async (...args: Parameters<typeof messages.publish>) => void held.push(args),
    subscribe: messages.subscribe.bind(messages)
  }
  return {
    ctx: Object.create(ctx, { messages: { value: holding } }) as ServiceContext,
    held,
    async send() {
      for (const args of held.splice(0)) await messages.publish(...args)
    }
  }
}

const probe = definePlugin({ name: 'message-probe', version: '1.0.0', description: 'Test only' })

describe.skipIf(!TEST_DATABASE_URL || !REDIS_URL)('messages between containers, on Redis and Postgres', () => {
  let test: TestDatabase
  let name: string
  let admin: Redis
  let open: { runtime: Runtime }[] = []

  beforeAll(async () => {
    admin = new Redis(REDIS_URL!, { lazyConnect: true, connectionName: 'shade-test-admin' })
  })
  afterAll(async () => {
    await admin.quit()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    name = `shade-test-${randomUUID()}`
  })
  afterEach(async () => {
    await Promise.all(open.map(({ runtime }) => runtime.close().catch(() => {})))
    open = []
    setPluginSwitch([], [])
    setFeatureSwitch([])
    setCustomRoles([])
    resetPermissions()
    await test.drop()
  })

  /** Two containers of one instance: one Redis (the same prefix), one database. */
  function instance(): { a: Runtime, b: Runtime } {
    const make = (which: string) => {
      const runtime = container(test, createRedisPorts(REDIS_URL!, { prefix: `${name}:`, name: `${name}-${which}`, onError: () => {} }))
      open.push({ runtime })
      return runtime
    }
    return { a: make('a'), b: make('b') }
  }

  it('gives another container a new Site URL at once', async () => {
    const { a, b } = instance()
    await b.follow()
    expect(await b.siteOrigin()).toBe('http://localhost:4321')
    await updateSettings(adminOn(a), { siteUrl: SITE })
    await eventually(async () => expect(await b.siteOrigin()).toBe(SITE))
  })

  it('gives another container a new time zone at once, the one cron schedules without their own run in', async () => {
    const { a, b } = instance()
    await b.follow()
    expect(await b.siteTimeZone()).toBe('Europe/Amsterdam')
    await updateSettings(adminOn(a), { timeZone: 'Europe/London' })
    await eventually(async () => expect(await b.siteTimeZone()).toBe('Europe/London'))
  })

  it('gives another container a new frontend\'s origin at once', async () => {
    const { a, b } = instance()
    await b.follow()
    expect(await b.frontendOrigins()).toEqual([])
    await test.db.insert(tables.frontends).values({ name: 'Shop', origin: 'https://shop.example.test' })
    // Without a message B keeps what it read.
    expect(await b.frontendOrigins()).toEqual([])
    await a.redis.ports.messages.publish('site', { kind: 'frontends' })
    await eventually(async () => expect(await b.frontendOrigins()).toEqual(['https://shop.example.test']))
  })

  it('gives another container a new custom role at once', async () => {
    const { a, b } = instance()
    await b.follow()
    await createCustomRole(adminOn(a), { key: 'translator', name: 'Translator', grants: roleGrants({ actions: ['content.read'] }) })
    // Container A loaded it; B's memory is its own (here they share a process, so B's is reset by hand).
    setCustomRoles([])
    expect(customRoleOf('translator')).toBeNull()
    await eventually(() => expect(customRoleOf('translator')?.grants).toEqual([{ action: 'content.read' }]))
  })

  it('switches a plugin in another container at once', async () => {
    await loadPlugins([probe], { db: test.db, migrate: false, pluginsDir: '.' })
    const { a, b } = instance()
    await b.follow()
    expect(isPluginOn('message-probe')).toBe(false)
    // A's announcement is held until B's memory is set back: sent at once, B could re-read before that and the
    // message would be spent.
    const { ctx, held, send } = holdingMessages(adminOn(a))
    await setPluginEnabled(ctx, 'message-probe', { enabled: true })
    expect(held).toContainEqual(['plugins', { kind: 'enabled' }])
    // As if B still had the switch from before.
    setPluginSwitch(['message-probe'], [])
    expect(isPluginOn('message-probe')).toBe(false)
    await send()
    await eventually(() => expect(isPluginOn('message-probe')).toBe(true))
  })

  it('switches a feature off in another container at once', async () => {
    const { a, b } = instance()
    await b.follow()
    expect(isFeatureOn('forms')).toBe(true)
    const { ctx, held, send } = holdingMessages(adminOn(a))
    await setFeature(ctx, 'forms', { enabled: false })
    expect(held).toContainEqual(['features', { kind: 'disabled' }])
    // As if B still had the switch from before.
    setFeatureSwitch([])
    expect(isFeatureOn('forms')).toBe(true)
    await send()
    await eventually(() => expect(isFeatureOn('forms')).toBe(false))
  })

  it('restarts another container at once when an admin asks', async () => {
    const { a, b } = instance()
    let restarts = 0
    const follower = followRestartRequests({
      messages: b.redis.ports.messages,
      latest: () => latestRestartRequest(test.db),
      startedAt: new Date(),
      onRequest: () => void restarts++
    })
    await follower.ready
    expect(restarts).toBe(0)
    await requestRestart(adminOn(a))
    await eventually(() => expect(restarts).toBe(1))
    await follower.stop()
  })

  it('re-reads at once when Redis comes back, for what it missed meanwhile', async () => {
    const { b } = instance()
    await b.follow()
    expect(await b.siteOrigin()).toBe('http://localhost:4321')
    // Changed while B's connection was down: no message reaches it.
    await updateSettings(lost(adminOn(b)), { siteUrl: SITE })
    expect(await b.siteOrigin()).toBe('http://localhost:4321')
    // Cuts B's subscription connection, as a network failure would; the driver connects again on its own.
    const list = await admin.call('CLIENT', 'LIST', 'TYPE', 'pubsub') as string
    const ids = list.split('\n').filter(line => line.includes(` name=${name}-b-messages `)).map(line => /\bid=(\d+)/.exec(line)![1]!)
    expect(ids).toHaveLength(1)
    await admin.call('CLIENT', 'KILL', 'ID', ids[0]!)
    await eventually(async () => expect(await b.siteOrigin()).toBe(SITE), 5000)
  })
})

describe.skipIf(!TEST_DATABASE_URL)('the 60-second safety re-read', () => {
  let test: TestDatabase
  let runtime: Runtime | undefined

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await runtime?.close().catch(() => {})
    runtime = undefined
    setFeatureSwitch([])
    setCustomRoles([])
    resetPermissions()
    await test.drop()
  })

  it('catches a change whose message was lost, within 60 seconds', async () => {
    const clock = manualClock()
    const { redis } = inMemory(clock)
    runtime = container(test, redis, clock)
    await runtime.follow()
    expect(await runtime.siteOrigin()).toBe('http://localhost:4321')
    // Another container changed the Site URL and a role, and their messages were lost (no messages port).
    const elsewhere = lost(adminOn(runtime))
    await updateSettings(elsewhere, { siteUrl: SITE })
    await createCustomRole(elsewhere, { key: 'translator', name: 'Translator', grants: roleGrants({ actions: ['content.read'] }) })
    setCustomRoles([])
    await clock.advance(SAFETY_REREAD_MS - 1)
    expect(await runtime.siteOrigin()).toBe('http://localhost:4321')
    expect(customRoleOf('translator')).toBeNull()
    await clock.advance(1)
    await eventually(async () => {
      expect(await runtime!.siteOrigin()).toBe(SITE)
      expect(customRoleOf('translator')).not.toBeNull()
    })
  })

  it('catches a lost message about an untrusted plugin\'s stop within 5 seconds, while the rest waits for 60', async () => {
    const clock = manualClock()
    const { redis } = inMemory(clock)
    runtime = container(test, redis, clock)
    const reloads: string[] = []
    Object.assign(runtime, { reloadUntrustedPlugins: async (cause?: { action: string }) => void reloads.push(cause?.action ?? '') })
    await test.db.insert(tables.untrustedPlugins).values({ name: 'greeter', version: '1.0.0', manifest: {} as never, code: 'export default {}' })
    await test.db.insert(tables.plugins).values({ name: 'greeter', enabled: true, settings: {} })
    await runtime.follow()
    expect(await runtime.siteOrigin()).toBe('http://localhost:4321')
    reloads.length = 0
    // Nothing changed: the 5-second re-read reloads nothing.
    await clock.advance(UNTRUSTED_SWITCH_REREAD_MS)
    // Its read of the switch goes on in real time: let it end before the rows change.
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(reloads).toEqual([])
    // The watchdog in another container stopped it, and the message was lost; the Site URL changed too, also unheard.
    await test.db.update(tables.plugins).set({ enabled: false }).where(eq(tables.plugins.name, 'greeter'))
    await test.db.update(tables.untrustedPlugins).set({ stoppedReason: 'it used 95% CPU', updatedAt: new Date() }).where(eq(tables.untrustedPlugins.name, 'greeter'))
    await updateSettings(lost(adminOn(runtime)), { siteUrl: SITE })
    await clock.advance(UNTRUSTED_SWITCH_REREAD_MS - 1)
    expect(reloads).toEqual([])
    await clock.advance(1)
    await eventually(() => expect(reloads).toEqual(['the 5-second re-read of the untrusted plugins\' switch']))
    // The other channels still wait for the 60-second re-read.
    expect(await runtime.siteOrigin()).toBe('http://localhost:4321')
    await clock.advance(SAFETY_REREAD_MS - 2 * UNTRUSTED_SWITCH_REREAD_MS - 1)
    expect(await runtime.siteOrigin()).toBe('http://localhost:4321')
    await clock.advance(1)
    await eventually(async () => expect(await runtime!.siteOrigin()).toBe(SITE))
  })

  it('catches a lost message about a feature switch within 60 seconds', async () => {
    const clock = manualClock()
    const { redis } = inMemory(clock)
    runtime = container(test, redis, clock)
    await runtime.follow()
    await setFeature(lost(adminOn(runtime)), 'files', { enabled: false })
    setFeatureSwitch([])
    await clock.advance(SAFETY_REREAD_MS - 1)
    expect(isFeatureOn('files')).toBe(true)
    await clock.advance(1)
    await eventually(() => expect(isFeatureOn('files')).toBe(false))
  })

  it('re-reads at once after a reconnect', async () => {
    const clock = manualClock()
    const { ports, redis } = inMemory(clock)
    runtime = container(test, redis, clock)
    await runtime.follow()
    expect(await runtime.siteOrigin()).toBe('http://localhost:4321')
    await updateSettings(lost(adminOn(runtime)), { siteUrl: SITE })
    expect(await runtime.siteOrigin()).toBe('http://localhost:4321')
    ports.reconnect()
    await eventually(async () => expect(await runtime!.siteOrigin()).toBe(SITE))
  })
})
