import { definePlugin, pluginKv, requestRebuild, type ServiceContext } from '@shadestack/plugin-sdk/server'

/**
 * A fixture of core's tests (decision 0002 point 2, decision 0012): the rebuild as a menu plugin uses it. A change to
 * the menu, which lives in the plugin's own tables, asks for a rebuild; the plugin's rebuild target, as the website
 * plugin's calls its site's build hook, keeps each burst it was asked to build. No instance ever has it.
 */
export default definePlugin({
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
    await pluginKv(ctx).set(`build:${await pluginKv(ctx).increment('builds')}`, { reasons: [...reasons] })
  }
})

/** The menu changed: the site shows it once it is built again. */
export function menuChanged(ctx: ServiceContext): void {
  requestRebuild(ctx, 'menu changed')
}
