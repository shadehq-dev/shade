import * as z from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import { derivedCapabilities } from '../../../../../kernel/modules/capabilities/index.ts'
import type { ShadeModule } from '../../../../../kernel/modules/define.ts'
// Through the entry that loads every feature's manifest part first, as the API does.
import { setUntrustedModules, validateModule } from '../../../../../exports/installed-all.ts'
import { SandboxPackageFile } from '../../../../../modules/packages/packages/shared/untrusted.ts'
import { matchSocket, socketEnvelope, SOCKET_LIMITS, type ModuleSocket } from '../../../../../modules/realtime/realtime/server/sockets.ts'

const socket = (over: Partial<ModuleSocket> = {}): ModuleSocket => ({
  path: '/rooms/:room',
  auth: 'account',
  messages: { say: z.object({ text: z.string().max(500) }) },
  topics: (_ctx, request) => [`room:${request.params.room}`],
  message: async () => {},
  ...over
})

const plugin = (sockets: unknown, extra: Partial<ShadeModule> = {}): ShadeModule => ({
  name: 'chat-probe',
  version: '1.0.0',
  description: 'Test plugin',
  accounts: { roles: { member: { can: ['chat.read'] } } },
  realtime: { sockets: sockets as never },
  ...extra
})

afterEach(() => setUntrustedModules([]))

describe('a plugin\'s sockets (decision 0014 point 15)', () => {
  it('loads a valid socket of each kind of auth, and finds it by path with its params', () => {
    const sockets = [
      socket(),
      socket({ path: '/gate', auth: { account: 'chat.read' }, maxMessagesPerSecond: 5, maxConnectionsPerAddress: 2 }),
      socket({ path: '/open', auth: 'public', rateLimit: { limit: 10, windowMs: 60_000, key: 'ip' } })
    ]
    expect(() => validateModule(plugin(sockets))).not.toThrow()
    expect(matchSocket(plugin(sockets), '/rooms/lobby')?.params).toEqual({ room: 'lobby' })
    expect(matchSocket(plugin(sockets), '/rooms')).toBeNull()
    expect(matchSocket(plugin(sockets), '/gate')?.socket.auth).toEqual({ account: 'chat.read' })
  })

  it('refuses what is wrong, all at once', () => {
    const problems = (sockets: unknown) => {
      try {
        validateModule(plugin(sockets))
        return ''
      } catch (error) {
        return (error as Error).message
      }
    }
    expect(problems('x')).toMatch(/realtime\.sockets must be a list/)
    expect(problems([socket({ auth: 'public' })])).toMatch(/a public socket needs a rate limit/)
    expect(problems([socket({ auth: 'session' as never })])).toMatch(/auth must be 'public', 'account' or \{ account/)
    expect(problems([socket({ auth: { account: 'other.thing' } })])).toMatch(/needs the ability "other.thing", which none of the plugin's account roles gives/)
    expect(problems([socket({ auth: { account: 'other:chat.read' } })])).toMatch(/not an ability of the plugin's own/)
    expect(problems([socket({ messages: {} })])).toMatch(/messages must name each message type/)
    expect(problems([socket({ messages: { 'bad type': z.string() } })])).toMatch(/not a message type/)
    expect(problems([socket({ messages: { say: 'text' as never } })])).toMatch(/must be a zod schema/)
    expect(problems([socket({ maxMessagesPerSecond: 21 })])).toMatch(/maxMessagesPerSecond is a whole number from 1 to 20/)
    expect(problems([socket({ maxConnectionsPerAddress: 11 })])).toMatch(/maxConnectionsPerAddress is a whole number from 1 to 10/)
    expect(problems([socket({ topics: undefined as never })])).toMatch(/topics must be a function/)
    expect(problems([socket({ message: undefined as never })])).toMatch(/message must be a function/)
    expect(problems([socket(), socket()])).toMatch(/is declared twice/)
    expect(problems([socket({ path: 'rooms' })])).toMatch(/must start with \//)
    expect(problems([{ ...socket(), extra: 1 }])).toMatch(/"extra" is not one of/)
    expect(problems([socket({ rateLimit: { limit: 5, windowMs: 60_000, key: 'token' as never } })])).toMatch(/socket \/rooms\/:room: an account socket's rate limit counts per ip or account/)
    // A rate limit that is no object at all is refused with what it lacks (null used to throw while checking).
    expect(problems([socket({ rateLimit: null as never })])).toMatch(/rateLimit.limit must be a whole number of at least 1/)
    expect(problems([socket({ rateLimit: 5 as never })])).toMatch(/rateLimit.windowMs must be a whole number of at least 1000/)
  })

  it('refuses too many sockets or message types, a socket without a path and messages that are no object', () => {
    const problems = (sockets: unknown) => {
      try {
        validateModule(plugin(sockets))
        return ''
      } catch (error) {
        return (error as Error).message
      }
    }
    const many = Array.from({ length: SOCKET_LIMITS.sockets + 1 }, (_, at) => socket({ path: `/rooms/${at}` }))
    expect(problems(many)).toMatch(new RegExp(`realtime\\.sockets: at most ${SOCKET_LIMITS.sockets} sockets`))
    expect(problems(many.slice(0, SOCKET_LIMITS.sockets))).toBe('')
    expect(problems(['/rooms'])).toMatch(/each socket must be \{ path, auth, messages, topics, message \}/)
    expect(problems([{ ...socket(), path: 3 }])).toMatch(/each socket must be \{ path, auth, messages, topics, message \}/)
    expect(problems([socket({ messages: 'say' as never })])).toMatch(/messages must name each message type/)
    const types = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`type${at}`, z.string()]))
    expect(problems([socket({ messages: types(SOCKET_LIMITS.messageTypes + 1) })])).toMatch(new RegExp(`at most ${SOCKET_LIMITS.messageTypes} message types`))
    expect(problems([socket({ messages: types(SOCKET_LIMITS.messageTypes) })])).toBe('')
  })

  it('refuses a realtime part that is not { sockets }', () => {
    expect(() => validateModule(plugin(undefined, { realtime: [] as never }))).toThrow(/realtime must be \{ sockets \}/)
    expect(() => validateModule(plugin(undefined, { realtime: { sockets: [], updates: true } as never }))).toThrow(/realtime: "updates" is not sockets/)
    expect(() => validateModule(plugin(undefined, { realtime: {} }))).not.toThrow()
  })

  it('shows each socket on the consent under realtime, apart from route updates, and the account ones under accounts too', () => {
    const lines = derivedCapabilities(plugin([socket(), socket({ path: '/gate', auth: { account: 'chat.read' } })]))
    expect(lines.realtime?.lines).toEqual(['socket /gate (account: chat.read)', 'socket /rooms/:room (account)'])
    expect(lines.accounts?.lines).toEqual(expect.arrayContaining(['socket /gate (chat.read)', 'socket /rooms/:room']))
  })

  it('refuses an untrusted plugin that has sockets, at load and in a sandbox package', () => {
    expect(() => setUntrustedModules([plugin([socket()], { accounts: undefined })])).toThrow('realtime: sockets need a trusted plugin: socket /rooms/:room (account)')
    const file = { format: 1, formatVersion: 2, name: 'cards', version: '1.0.0', description: 'Cards', capabilities: { realtime: {} }, routes: [], code: 'export default {}' }
    expect(SandboxPackageFile.safeParse(file).success).toBe(true)
    expect(SandboxPackageFile.safeParse({ ...file, realtime: { sockets: [] } }).success).toBe(false)
  })

  it('writes a message as JSON of at most 64 KB with a type', () => {
    expect(JSON.parse(socketEnvelope('chat.said', { text: 'hi' }))).toEqual({ type: 'chat.said', data: { text: 'hi' } })
    expect(socketEnvelope('ping')).toBe('{"type":"ping"}')
    expect(() => socketEnvelope('not a type')).toThrow(/message type/)
    expect(() => socketEnvelope('big', { text: 'x'.repeat(SOCKET_LIMITS.messageBytes) })).toThrow(/at most 64 KB/)
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    expect(() => socketEnvelope('loop', cycle)).toThrow(/is JSON/)
  })
})
