import { assertCan, assertModuleAdmin, defineModule, validation } from '@shadestack/module-sdk/server'
import * as z from 'zod'
import { collectionTables } from './server/collections.generated.sql.ts'
import { slotNotes } from './shared/collections.ts'

/**
 * Its permissions: admins have them, editors don't (no grants), so the parts that need `read` show to admins only.
 * `write` is checked nowhere: an action its roles may hold beyond their required one.
 */
export const ACTIONS = { 'slot-probe.read': [], 'slot-probe.write': [] } as const

declare module '@shadestack/module-sdk/shared' {
  interface ActionRegistry {
    'slot-probe.read': true
    'slot-probe.write': true
  }
}

const EchoInput = z.object({ name: z.string().trim().min(1, 'Fill in a name').max(80), colour: z.enum(['red', 'blue']), loud: z.boolean().default(false) })

/**
 * A fixture of core's tests (decision 0012): a module in every place of the admin. Its own sidebar group with its
 * page, whose form is built from the admin host's field components; three dashboard widgets (one for every editor,
 * one for admins only, one that throws while it sets up); a panel beside the notes' editor, for admins only, that
 * reads the entry and changes it through the API, and one that throws while it renders; a settings section, for
 * admins only, whose check goes through a route only admins may call (`assertModuleAdmin`), and one that throws once
 * mounted. Two team roles on the Roles screen (module roles): a lead, who holds `read` always and `write` by default and
 * manages the leads and helpers, and a helper. The browser tests install it as a package, switched off (e2e/server.ts);
 * its spec switches it on and off again; its roles stay while it is off. No instance ever has it.
 */
export default defineModule({
  name: 'slot-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin in every place of the admin.',
  // What it may do (decision 0011): what its parts need, declared.
  capabilities: { http: {}, adminPlaces: {}, teamRoles: {} },
  permissions: {
    actions: ACTIONS,
    roles: {
      lead: { label: 'slotProbe.roles.lead', description: 'slotProbe.roles.leadDescription', required: ['slot-probe.read', { action: 'team.roles.give', roles: ['lead', 'helper'] }], actions: ['slot-probe.write'] },
      helper: { label: 'slotProbe.roles.helper' }
    }
  },
  db: { tables: {}, migrationsFolder: 'migrations', collectionTables },
  collections: [slotNotes],
  settings: { fields: [{ kind: 'text', name: 'greeting', label: 'Greeting', maxLength: 80 }] },
  server: {
    routes: [
      {
        method: 'POST',
        path: '/echo',
        handler: async (ctx, request) => {
          assertCan(ctx.actor, 'slot-probe.read')
          const parsed = EchoInput.safeParse(request.body)
          if (!parsed.success) throw validation('Check the fields', parsed.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })))
          return { echo: `${parsed.data.name} likes ${parsed.data.colour}${parsed.data.loud ? '!' : '.'}` }
        }
      },
      {
        // What a settings section's button calls: module configuration, for admins only, whatever its own actions.
        method: 'POST',
        path: '/check',
        handler: async (ctx) => {
          assertModuleAdmin(ctx)
          return { ok: true }
        }
      }
    ]
  },
  admin: {
    locales: 'admin/locales',
    pages: [{ path: '/modules/slot-probe/form', name: 'slot-probe-form', file: 'admin/FormPage.vue' }],
    sidebar: {
      group: { label: 'slotProbe.group', icon: 'i-lucide-flask-round', section: 'insights' },
      entries: [{ label: 'slotProbe.sidebar', icon: 'i-lucide-text-cursor-input', to: '/modules/slot-probe/form', requires: 'slot-probe.read' }]
    },
    widgets: [
      { id: 'everyone', label: 'slotProbe.widgets.everyone', file: 'admin/EveryoneWidget.vue', requires: 'content.read', size: 'medium' },
      { id: 'admins', label: 'slotProbe.widgets.admins', file: 'admin/AdminsWidget.vue', requires: 'slot-probe.read' },
      { id: 'broken', label: 'slotProbe.widgets.broken', file: 'admin/BrokenWidget.vue', requires: 'content.read', size: 'wide' }
    ],
    panels: [
      { id: 'facts', label: 'slotProbe.panel', file: 'admin/FactsPanel.vue', collections: ['slot-probe-notes'], requires: 'slot-probe.read' },
      { id: 'broken', label: 'slotProbe.brokenPanel', file: 'admin/BrokenPanel.vue', collections: ['slot-probe-notes'], requires: 'slot-probe.read' }
    ],
    settings: [
      { id: 'general', label: 'slotProbe.settings.title', file: 'admin/SettingsSection.vue' },
      { id: 'broken', label: 'slotProbe.brokenSettings', file: 'admin/BrokenSettings.vue' }
    ]
  }
})
