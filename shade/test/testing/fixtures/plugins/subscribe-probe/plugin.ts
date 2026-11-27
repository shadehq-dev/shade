import { definePlugin, pluginKv } from '@shadestack/plugin-sdk/server'

/**
 * A fixture of core's tests (decision 0002 point 2, decision 0014): the event bus as a search plugin hears it. A
 * published entry is indexed and an entry deleted is taken out, each on the worker after the change committed, as the
 * plugin's own actor. No instance ever has it.
 */
export default definePlugin({
  name: 'subscribe-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin that hears events.',
  capabilities: {
    subscribe: {},
    kv: { data: { purpose: 'What it indexed', personal: 'none' } }
  },
  on: {
    'entries.entry.published': async (ctx, event) => {
      await pluginKv(ctx).set(`indexed:${event.subject.id}`, { by: ctx.actor?.plugin ?? null })
    },
    'entries.entry.deleted': async (ctx, event) => {
      await pluginKv(ctx).delete(`indexed:${event.subject.id}`)
    }
  }
})
