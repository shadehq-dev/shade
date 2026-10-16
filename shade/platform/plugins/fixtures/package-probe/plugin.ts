import { definePlugin } from '@shadecms/plugin-sdk/server'
import { ACTIONS, helloBlock } from './shared/block'

/**
 * The plugin in the e2e tests' packages (`e2e/fixtures/dev-probe-*.shade-plugin.json`, made by
 * e2e/fixtures/make-packages.ts): a route, an admin page with its texts and sidebar entry, and a block for the site,
 * all loaded at runtime from an installed package (roadmap 15.2, 15.3). The version is set when the packages are made.
 */
export default definePlugin({
  name: 'dev-probe',
  version: '0.0.1',
  shade: '*',
  description: 'Loaded from a folder',
  server: { routes: [{ method: 'GET', path: '/hello', auth: 'public', handler: async () => ({ hello: 'from a folder' }) }] },
  permissions: { actions: ACTIONS },
  admin: {
    locales: 'admin/locales',
    pages: [{ path: '/plugins/dev-probe/probe', name: 'dev-probe', file: 'admin/ProbePage.vue' }],
    sidebar: [{ label: 'devProbe.sidebar', icon: 'i-lucide-flask-conical', to: '/plugins/dev-probe/probe', requires: 'dev-probe.read' }]
  },
  blocks: { definitions: [helloBlock] }
})
