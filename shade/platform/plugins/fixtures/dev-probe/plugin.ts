import { definePlugin } from '@shadecms/plugin-sdk/server'

/** A plugin loaded from its folder in development mode (dev.test.ts). */
export default definePlugin({
  name: 'dev-probe',
  version: '0.0.1',
  shade: '*',
  description: 'Loaded from a folder',
  server: { routes: [{ method: 'GET', path: '/hello', auth: 'public', handler: async () => ({ hello: 'from a folder' }) }] }
})
