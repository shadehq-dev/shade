import { defineModule, sendRealtimeUpdate, type ServiceContext } from '@shadestack/module-sdk/server'
import * as z from 'zod'

/**
 * A fixture of core's tests (decision 0002 point 2, decision 0013): realtime updates as a waiting-list module uses them.
 * The page of a counter's queue listens to its topic; when the next number is called, the module tells it, and the page
 * asks again. No instance ever has it.
 */
export default defineModule({
  name: 'realtime-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin with realtime updates.',
  capabilities: { http: {}, realtime: {} },
  server: {
    routes: [
      {
        method: 'GET',
        path: '/counters/:counter',
        auth: 'public',
        rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' },
        answer: z.object({ serving: z.number().nullable() }),
        realtime: request => `counter:${request.params.counter}`,
        handler: async () => ({ serving: null })
      }
    ]
  }
})

/** The next number at a counter is called: its page asks again. */
export async function nextCalled(ctx: ServiceContext, counter: string): Promise<void> {
  await sendRealtimeUpdate(ctx, `counter:${counter}`)
}
