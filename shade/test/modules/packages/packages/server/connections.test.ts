// Every feature's manifest part, and with them the capabilities' definitions (decision 0011).
import '../../../../../exports/manifest-parts.ts'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { asModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { TEST_TLS_CERT, TEST_TLS_KEY } from '../../../../testing/fixtures/outbound-tls.ts'
import { localConnectionLimiter } from '../../../../../kernel/connections.ts'
import { connectionRefusal } from '../../../../../kernel/modules/capabilities/index.ts'
import { defineModule, loadModules } from '../../../../../kernel/modules/index.ts'
import { connectionVerdict, moduleConnections, withProcessConnections } from '../../../../../modules/packages/packages/server/connections.ts'
import { stubModuleNetwork } from '../../../../../modules/packages/packages/server/network.ts'
import { NetworkParamsSchema } from '../../../../../modules/packages/packages/shared/capabilities.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * `ctx.connections` for trusted modules' processes (decision 0014 point 13): only what the `streams` of the module's `network`
 * capability name, each refusal counted for the module. The transports themselves are tested in `kernel/connections.test.ts`.
 */

const PUBLIC = '8.8.8.8'

describe('the connections rules for one address (decision 0014 point 13.2)', () => {
  const hosts = ['wss://feed.example.test', 'https://*.events.example.test']
  const verdict = (url: string) => connectionVerdict(new URL(url), hosts)

  it('allows a declared host with the declared protocol, on the default port', () => {
    expect(verdict('wss://feed.example.test/v1?token=1')).toEqual({ allow: true })
    expect(verdict('https://a.events.example.test/stream')).toEqual({ allow: true })
  })

  it('refuses another host, the other protocol, another port and a wildcard\'s own domain', () => {
    expect(verdict('wss://evil.example.test/')).toEqual({ allow: false, reason: 'host' })
    expect(verdict('https://feed.example.test/')).toEqual({ allow: false, reason: 'host' })
    expect(verdict('wss://a.events.example.test/')).toEqual({ allow: false, reason: 'host' })
    expect(verdict('wss://feed.example.test:8443/')).toEqual({ allow: false, reason: 'port' })
    expect(verdict('https://events.example.test/')).toEqual({ allow: false, reason: 'host' })
  })

  it('words a refusal as the capability refusal, with the scheme and host only', () => {
    expect(connectionRefusal('feeds', 'wss://evil.example', 'host')).toBe('The feeds module does not have the network capability for a stream to wss://evil.example (not a declared host with that protocol)')
  })

  it('checks the declaration: wss:// or https:// with a public host name, nothing else', () => {
    expect(NetworkParamsSchema.safeParse({ streams: ['wss://feed.example.test', 'https://*.example.test'] }).success).toBe(true)
    for (const bad of ['feed.example.test', 'ws://feed.example.test', 'http://feed.example.test', 'wss://127.0.0.1', 'wss://localhost', 'wss://feed.example.test/path', 'wss://feed.example.test:8443']) {
      expect(NetworkParamsSchema.safeParse({ streams: [bad] }).success, bad).toBe(false)
    }
    expect(NetworkParamsSchema.safeParse({ streams: [] }).success).toBe(false)
  })
})

describe('ctx.connections (decision 0014 point 13)', () => {
  let test: TestDatabase
  let server: Server
  let port = 0
  let restore = () => {}

  const feeds = defineModule({
    name: 'feeds',
    version: '1.0.0',
    description: 'Reads a feed',
    capabilities: { network: { streams: ['https://events.example.test'] } }
  })
  const quiet = defineModule({ name: 'quiet', version: '1.0.0', description: 'Connects to nothing', capabilities: {} })

  beforeAll(async () => {
    test = await createTestDatabase()
    server = createServer({ key: TEST_TLS_KEY, cert: TEST_TLS_CERT }, (_request, response) => {
      response.writeHead(200)
      response.write('data: hello\n\n')
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
    restore = stubModuleNetwork({ resolve: async () => [PUBLIC], dial: () => ({ host: '127.0.0.1', port }), ca: TEST_TLS_CERT })
    await loadModules([feeds, quiet], { db: test.db, migrate: false, modulesDir: '.' })
  })
  afterAll(async () => {
    restore()
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.moduleRefusals)
  })

  const as = (): ServiceContext => testContext(test.db)
  const own = (plugin = 'feeds') => asModule(as(), plugin)
  const refusals = async (plugin = 'feeds') =>
    (await test.owner.select().from(tables.moduleRefusals).where(eq(tables.moduleRefusals.module, plugin)))[0]?.count ?? 0
  const handlers = { message: () => {} }

  it('opens a stream to a declared host, as the module, and closes it with the process', async () => {
    const heard: string[] = []
    const { ctx, closeAll } = withProcessConnections(own())
    const connection = await ctx.connections!.open('https://events.example.test/feed', { message: chunk => void heard.push(Buffer.from(chunk as Uint8Array).toString()) })
    for (let waited = 0; !heard.length && waited < 3000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10))
    expect(heard).toEqual(['data: hello\n\n'])
    expect(connection.state).toBe('open')
    await closeAll()
    expect(connection.state).toBe('closed')
    expect(await refusals()).toBe(0)
  })

  it('refuses an undeclared host, a host with the other protocol and an internal address, counted for the module', async () => {
    const connections = moduleConnections(own())
    await expect(connections.open('https://evil.example.test/', handlers)).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The feeds module does not have the network capability for a stream to https://evil.example.test (not a declared host with that protocol)' })
    await expect(connections.open('wss://events.example.test/', handlers)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(connections.open('https://127.0.0.1/', handlers)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await refusals()).toBe(3)
    expect(connections.statuses()).toEqual([])
  })

  it('refuses a module that did not declare the capability', async () => {
    await expect(moduleConnections(own('quiet')).open('https://events.example.test/', handlers)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await refusals('quiet')).toBe(1)
  })

  it('refuses a connection past the limit with a plain sentence', async () => {
    const connections = moduleConnections(own(), { limiter: localConnectionLimiter(1) })
    await connections.open('https://events.example.test/', handlers)
    await expect(connections.open('https://events.example.test/', handlers)).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining('already holds 8 connections') })
    await connections.closeAll()
  })

  it('has no connections on a context that is not a process\'s, and none for a context a module made up', async () => {
    expect(own().connections).toBeUndefined()
    expect(() => moduleConnections(as())).toThrow(/for a module/)
    expect(() => moduleConnections(Object.create(as(), { plugin: { value: 'feeds' } }) as ServiceContext)).toThrow(/for a module/)
  })
})
