import { definePlugin } from '@shadestack/plugin-sdk/server'

/** A plugin loaded from its folder in development mode (dev.test.ts). */
export default definePlugin({
  name: 'dev-probe',
  version: '0.0.1',
  shade: '*',
  description: 'Loaded from a folder',
  // What it may do (decision 0011): what its parts need, declared.
  capabilities: { http: {} },
  server: { routes: [{ method: 'GET', path: '/hello', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: async () => ({ hello: 'from a folder' }) }] }
})
