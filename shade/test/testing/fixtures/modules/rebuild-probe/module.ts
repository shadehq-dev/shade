import { defineModule, moduleKv, requestRebuild, type ServiceContext } from '@shadestack/module-sdk/server'

/**
 * A fixture of core's tests (decision 0002 point 2, decision 0012): the rebuild as a menu module uses it. A change to
 * the menu, which lives in the module's own tables, asks for a rebuild; the module's rebuild target, as the website
 * module's calls its site's build hook, keeps each burst it was asked to build. No instance ever has it.
 */
export default defineModule({
  name: 'rebuild-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin that rebuilds.',
  uses: ['rebuild.request'],
  capabilities: {
    rebuild: {},
    kv: { data: { purpose: 'The builds it was asked for', personal: 'none' } }
  },
  rebuild: async (ctx, { reasons }) => {
    await moduleKv(ctx).set(`build:${await moduleKv(ctx).increment('builds')}`, { reasons: [...reasons] })
  }
})

/** The menu changed: the site shows it once it is built again. */
export function menuChanged(ctx: ServiceContext): void {
  requestRebuild(ctx, 'menu changed')
}
