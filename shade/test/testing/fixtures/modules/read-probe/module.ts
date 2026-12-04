import { defineModule, listPublicEntries } from '@shadestack/module-sdk/server'

/**
 * A fixture of core's tests (decision 0002 point 2, decision 0012): the content capability as an events-calendar
 * module serves it. Its read model, under its own prefix of the content API, gives a site the titles of what is
 * published, read as the module's reader. No instance ever has it.
 */
export default defineModule({
  name: 'read-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin with a read model.',
  requires: { 'entry-probe': '^0.1.0' },
  uses: ['content.read'],
  capabilities: { content: {} },
  read: {
    routes: [
      { path: '/titles', summary: 'The titles of the published posts', handler: async ctx => (await listPublicEntries(ctx, 'entry-probe-posts', {})).items.map(item => item.data.title) }
    ]
  }
})
