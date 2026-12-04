import { assertCan, defineModule } from '@shadestack/module-sdk/server'
import { count } from 'drizzle-orm'
import { collectionTables } from './server/collections.generated.sql.ts'
import { devProbeNotes } from './server/notes.sql.ts'
import { ACTIONS } from './shared/actions.ts'
import { itemsCollection } from './shared/collections.ts'

/**
 * The fixture module of core's tests (decision 0011): the e2e tests' packages (`e2e/fixtures/dev-probe-*`, made by
 * e2e/fixtures/make-packages.ts) and the packaging tests. A public route and a signed-in one on a table of its own,
 * a collection with tables of its own (both in its migrations), an admin page with its texts and sidebar entry, and
 * a head part for the site, all from a server package (roadmap 15.2, 15.3, 15.5). The version is set when the e2e packages are made.
 */
export default defineModule({
  name: 'dev-probe',
  version: '0.0.1',
  shade: '*',
  description: 'Loaded from a folder',
  // What it may do (decision 0011): what its parts need, declared.
  capabilities: { http: {}, consent: {} },
  // Its head part only adds a meta tag (decision 0017 point 6).
  consent: { exempt: { reason: 'Its head part adds one meta tag: no cookie, nothing loaded or sent.' } },
  server: {
    routes: [
      { method: 'GET', path: '/hello', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: async () => ({ hello: 'from a folder' }) },
      {
        method: 'GET',
        path: '/notes',
        handler: async (ctx) => {
          assertCan(ctx.actor, 'dev-probe.read')
          const [row] = await ctx.db.select({ total: count() }).from(devProbeNotes)
          return { notes: row?.total ?? 0 }
        }
      }
    ]
  },
  db: {
    tables: { devProbeNotes },
    migrationsFolder: 'migrations',
    collectionTables
  },
  collections: [itemsCollection],
  permissions: { actions: ACTIONS },
  admin: {
    locales: 'admin/locales',
    pages: [{ path: '/modules/dev-probe/probe', name: 'dev-probe', file: 'admin/ProbePage.vue' }],
    sidebar: [{ label: 'devProbe.sidebar', icon: 'i-lucide-flask-conical', to: '/modules/dev-probe/probe', requires: 'dev-probe.read' }]
  }
})
