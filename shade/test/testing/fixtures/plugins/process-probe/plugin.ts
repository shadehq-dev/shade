import { definePlugin, pluginKv, type ServiceContext } from '@shadestack/plugin-sdk/server'

/** Resolves once `signal` aborts: a process runs until it is stopped. */
const untilStopped = (signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) resolve()
  else signal.addEventListener('abort', () => resolve(), { once: true })
})

/**
 * A fixture of core's tests (decision 0013 point 12): a trusted plugin with two processes. `counter` (one per instance,
 * on a lease) counts its starts in its kv as the plugin's own actor, then runs until it is stopped; `crash` (on every
 * worker) throws at once, so it goes to backoff and, after one restart, to failed. The process thread's test and the
 * browser tests install it; no instance ever has it.
 */
export default definePlugin({
  name: 'process-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin with processes.',
  capabilities: {
    process: { processes: { counter: { mode: 'singleton', stopTimeoutMs: 2_000 }, crash: { mode: 'per-instance', memoryMb: 64, maxRestarts: 1 } } },
    kv: { data: { purpose: 'How often its counter process started', personal: 'none' } }
  },
  processes: [
    {
      name: 'counter',
      run: async (ctx: ServiceContext, signal: AbortSignal) => {
        const kv = pluginKv(ctx)
        // Who it runs as, and its lease's token: the thread's test reads them back.
        await kv.set('started-as', { role: ctx.actor?.role ?? null, plugin: ctx.actor?.plugin ?? null, leaseToken: ctx.leaseToken ?? null, hasConnections: ctx.connections !== undefined })
        await kv.increment('starts')
        await untilStopped(signal)
      }
    },
    {
      name: 'crash',
      run: async () => {
        throw new Error('The probe crashed on purpose')
      }
    }
  ]
})
