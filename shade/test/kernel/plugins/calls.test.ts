import { fileURLToPath } from 'node:url'
import * as z from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import { pluginActor, systemActor } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { definePluginCalls, providesShapeProblems } from '../../../kernel/plugins/calls.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import { callPlugin, loadPlugins, validatePlugin } from '../../../exports/plugins-all.ts'
import { setPluginSwitch } from '../../../kernel/plugins/switch.ts'
import { resetPermissions } from '../../../kernel/permissions.ts'

const pluginsDir = fileURLToPath(new URL('../../testing/fixtures/plugins', import.meta.url))
const unusedDb = {} as never

/** The contract a `/shared` entry of the offering plugin would export. */
const CONTRACT = {
  start: { input: z.object({ amount: z.number().int().min(1) }), answer: z.object({ id: z.string(), by: z.string(), caller: z.string() }) }
}

const seen: ServiceContext[] = []
const offering: ShadePlugin = {
  name: 'call-giver',
  version: '1.2.0',
  description: 'Offers a call',
  provides: definePluginCalls(CONTRACT, {
    start: async (ctx, input, { caller }) => {
      seen.push(ctx)
      return { id: `p-${input.amount}`, by: ctx.plugin ?? '', caller }
    }
  })
}
const caller: ShadePlugin = { name: 'call-taker', version: '1.0.0', description: 'Calls', requires: { 'call-giver': '^1.0.0' } }
const stranger: ShadePlugin = { name: 'call-stranger', version: '1.0.0', description: 'Calls without requiring' }

const ctxOf = (plugin: string | undefined, actor = systemActor('test')): ServiceContext => ({ db: unusedDb, actor, via: 'api', ...(plugin ? { plugin } : {}) }) as unknown as ServiceContext

async function load(on: string[]) {
  await loadPlugins([offering, caller, stranger], { db: unusedDb, migrate: false, pluginsDir })
  setPluginSwitch(['call-giver', 'call-taker', 'call-stranger'], on)
}

afterEach(async () => {
  seen.length = 0
  setPluginSwitch([], [])
  await loadPlugins([], { db: unusedDb, migrate: false, pluginsDir })
  resetPermissions()
})

describe('calls between plugins (decision 0012 point 25, D8)', () => {
  it('runs a call of a plugin it requires, with checked input and answer, as the offering plugin for whoever caused it', async () => {
    await load(['call-giver', 'call-taker'])
    const ctx = ctxOf('call-taker', pluginActor('call-taker'))
    await expect(callPlugin(ctx, 'call-giver', CONTRACT, 'start', { amount: 5 })).resolves.toEqual({ id: 'p-5', by: 'call-giver', caller: 'call-taker' })
    // The caller's database (its transaction) travels with the call; a plugin's own actor becomes the offering plugin's.
    expect(seen[0]!.db).toBeDefined()
    expect(seen[0]!.actor).toMatchObject({ role: 'plugin', plugin: 'call-giver' })
  })

  it('checks the input before the handler runs', async () => {
    await load(['call-giver', 'call-taker'])
    await expect(callPlugin(ctxOf('call-taker'), 'call-giver', CONTRACT, 'start', { amount: 0 })).rejects.toThrow()
    expect(seen).toEqual([])
  })

  it('refuses a plugin that does not require the other, code that is no plugin\'s, an unknown call and an offering plugin that is off', async () => {
    await load(['call-giver', 'call-taker', 'call-stranger'])
    await expect(callPlugin(ctxOf('call-stranger'), 'call-giver', CONTRACT, 'start', { amount: 1 })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(callPlugin(ctxOf(undefined), 'call-giver', CONTRACT, 'start', { amount: 1 })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const other = { refund: CONTRACT.start }
    await expect(callPlugin(ctxOf('call-taker'), 'call-giver', other, 'refund', { amount: 1 })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    setPluginSwitch(['call-giver', 'call-taker'], ['call-taker'])
    await expect(callPlugin(ctxOf('call-taker'), 'call-giver', CONTRACT, 'start', { amount: 1 })).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    expect(seen).toEqual([])
  })

  it('checks the answer against the caller\'s contract too', async () => {
    await load(['call-giver', 'call-taker'])
    const stricter = { start: { input: CONTRACT.start.input, answer: z.object({ id: z.string().startsWith('x-') }) } }
    await expect(callPlugin(ctxOf('call-taker'), 'call-giver', stricter, 'start', { amount: 2 })).rejects.toThrow()
  })

  it('checks provides on its own: names, schemas and handlers; never in an untrusted plugin', () => {
    expect(providesShapeProblems({ provides: { 'Bad-name': { input: 1, answer: z.string(), handler: 'x' } } })).toEqual([
      'provides "Bad-name": a call\'s name is camelCase (start, refund)',
      'provides "Bad-name": input must be a zod schema',
      'provides "Bad-name": handler must be a function'
    ])
    expect(providesShapeProblems({ provides: [] })).toEqual(['provides must be { <call>: { input, answer, handler } }'])
    expect(providesShapeProblems({ provides: {}, sandbox: {} })).toEqual(['an untrusted plugin offers no calls (provides; decision 0012 point 25)'])
    expect(() => validatePlugin({ ...offering, name: 'call-bad', provides: { start: { ...CONTRACT.start, handler: 1 } } } as never)).toThrow(/handler must be a function/)
  })
})
