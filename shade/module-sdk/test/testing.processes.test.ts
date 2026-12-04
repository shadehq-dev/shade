import { describe, expect, it } from 'vitest'
import { moduleOfContext, type ServiceContext } from '../../kernel/context.ts'
import { defineModule } from '../../kernel/modules/define.ts'
import { runProcessOnce } from '../testing.ts'

/*
 * The testing entry's `runProcessOnce` (decision 0013 point 12): a module's own tests run one of its processes as the
 * worker would, as the module's own actor, and learn whether it honoured its signal.
 */

const seen: { role: string | null, plugin: string | null }[] = []
const plugin = defineModule({
  name: 'presence-probe',
  version: '0.1.0',
  description: 'Test only',
  capabilities: { process: { processes: { polite: { mode: 'singleton' }, quick: { mode: 'singleton' }, broken: { mode: 'singleton' }, deaf: { mode: 'singleton', stopTimeoutMs: 1_000 } } } },
  processes: [
    {
      name: 'polite',
      run: async (ctx, signal) => {
        seen.push({ role: ctx.actor?.role ?? null, plugin: moduleOfContext(ctx) })
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      }
    },
    { name: 'quick', run: async () => {} },
    { name: 'broken', run: async () => {
      throw new Error('no token')
    } },
    { name: 'deaf', run: () => new Promise<void>(resolve => setTimeout(resolve, 5_000)) }
  ]
})
const ctx = { db: {}, actor: { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'Test' } } as unknown as ServiceContext

describe('runProcessOnce', () => {
  it('runs a plugin\'s process once as its own actor, and says whether it honoured its signal', async () => {
    expect(await runProcessOnce(ctx, plugin, 'polite', { forMs: 10 })).toEqual({ ended: 'stopped' })
    expect(seen).toEqual([{ role: 'package', plugin: 'presence-probe' }])
    expect(await runProcessOnce(ctx, plugin, 'quick')).toEqual({ ended: 'ended' })
    expect(await runProcessOnce(ctx, plugin, 'broken')).toMatchObject({ ended: 'threw', error: { message: 'no token' } })
    expect(await runProcessOnce(ctx, plugin, 'deaf', { forMs: 10 })).toEqual({ ended: 'timeout' })
    await expect(runProcessOnce(ctx, plugin, 'missing')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
