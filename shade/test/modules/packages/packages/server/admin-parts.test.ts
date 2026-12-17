import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Actor } from '../../../../../kernel/actor.ts'
import { moduleOfContext, type ServiceContext } from '../../../../../kernel/context.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import type { ShadeModule } from '../../../../../kernel/modules/define.ts'
import { asksForMore, derivedCapabilities } from '../../../../../kernel/modules/capabilities/index.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { loadModules, setUntrustedModules, validateModule } from '../../../../../exports/installed-all.ts'
import { adminFilesOf, adminPartsView, adminPlacesOf, inboxItemsOf, searchItemsOf, sidebarEntriesOf, type ModuleAdmin } from '../../../../../modules/packages/packages/shared/admin-parts.ts'
import { loadDevModules } from '../../../../../kernel/modules/dev.ts'
import { adminFrameOrigins, moduleHasAdminPart } from '../../../../../modules/packages/packages/server/admin-parts.ts'
import { modulePackagesAdmin, type LoadedModulePackage } from '../../../../../modules/packages/packages/server/packages.ts'

/*
 * The admin's parts of a module (decision 0012): checked by their feature part like every part of the manifest, refused
 * whole when anything is off, and handed to the admin with settings sections for admins only.
 */

const unusedDb = {} as never

/** Core's fixture module in every place of the admin, loaded from its folder as a development module is. */
let slotProbe: ShadeModule
beforeAll(async () => {
  const [loaded] = await loadDevModules([fileURLToPath(new URL('../../../../testing/fixtures/modules/slot-probe', import.meta.url))])
  slotProbe = loaded!.plugin
})

/** A module with the given admin part, its own action and one collection of its own. */
function withAdmin(admin: unknown, extra: Partial<ShadeModule> = {}): ShadeModule {
  return {
    name: 'slot-test',
    version: '1.0.0',
    description: 'Test',
    permissions: { actions: { 'slot-test.read': [] } as never },
    // The collection its panels stand beside: only core's or the module's own are allowed.
    collections: [{ slug: 'slot-test-notes', labels: { singular: 'Note', plural: 'Notes' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }] }] as never,
    db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'slot-test-notes': { main: {} } } } as never,
    admin: admin as ModuleAdmin,
    ...extra
  }
}

const widget = { id: 'counts', label: 'Counts', file: 'admin/Counts.vue', requires: 'slot-test.read' }
const panel = { id: 'facts', label: 'Facts', file: 'admin/Facts.vue', requires: 'slot-test.read', collections: ['slot-test-notes'] }
const section = { id: 'general', label: 'General', file: 'admin/Settings.vue' }

afterEach(() => resetPermissions())

describe('the admin slot (decision 0012)', () => {
  it('takes widgets, panels, settings sections and a sidebar group of the plugin’s own', () => {
    expect(() => validateModule(withAdmin({
      widgets: [widget, { ...widget, id: 'site', requires: 'content.read', size: 'wide' }],
      panels: [panel, { ...panel, id: 'more', requires: 'collections.slot-test-notes.update', collections: ['slot-test-notes'] }],
      settings: [section],
      sidebar: { group: { label: 'Slot test', icon: 'i-lucide-box' }, entries: [{ label: 'Home', icon: 'i-lucide-house', to: '/modules/slot-test/home', requires: 'slot-test.read' }] },
      pages: [{ path: '/modules/slot-test/home', file: 'admin/Home.vue' }]
    }))).not.toThrow()
    expect(() => validateModule(slotProbe)).not.toThrow()
  })

  it('takes panels on the People screen’s contacts, each with an action the plugin has, once each (decision 0002 point 24.5)', () => {
    const contactPanel = { id: 'orders', label: 'Orders', file: 'admin/ContactOrders.vue', requires: 'slot-test.read' }
    expect(() => validateModule(withAdmin({ contactPanels: [contactPanel] }))).not.toThrow()
    expect(adminPlacesOf({ contactPanels: [contactPanel] } as ModuleAdmin)).toEqual({ contactPanels: ['orders'] })
    expect(adminFilesOf({ contactPanels: [contactPanel] } as ModuleAdmin)).toEqual(['admin/ContactOrders.vue'])
    expect(() => validateModule(withAdmin({ contactPanels: [{ ...contactPanel, requires: 'other-plugin.read' }] }))).toThrow(/contact panel "orders"/)
    expect(() => validateModule(withAdmin({ contactPanels: [contactPanel, contactPanel] }))).toThrow(/contact panel "orders" is declared twice/)
    expect(() => validateModule(withAdmin({ contactPanels: [{ ...contactPanel, collections: ['slot-test-notes'] }] }))).toThrow(/Unrecognized key: "collections"/)
  })

  it('takes panels on the Organisations screen\'s organisations, each with an action the plugin has, once each (decision 0009 point 28)', () => {
    const panel = { id: 'orders', label: 'Orders', file: 'admin/OrganisationOrders.vue', requires: 'slot-test.read' }
    expect(() => validateModule(withAdmin({ organisationPanels: [panel] }))).not.toThrow()
    expect(adminPlacesOf({ organisationPanels: [panel] } as ModuleAdmin)).toEqual({ organisationPanels: ['orders'] })
    expect(adminFilesOf({ organisationPanels: [panel] } as ModuleAdmin)).toEqual(['admin/OrganisationOrders.vue'])
    expect(() => validateModule(withAdmin({ organisationPanels: [{ ...panel, requires: 'other-plugin.read' }] }))).toThrow(/organisation panel "orders"/)
    expect(() => validateModule(withAdmin({ organisationPanels: [panel, panel] }))).toThrow(/organisation panel "orders" is declared twice/)
  })

  it('takes buttons on every collection’s list, each a link to one of the plugin’s own pages (batch E5)', () => {
    const action = { label: 'Import', icon: 'i-lucide-file-up', to: '/modules/slot-test/import' }
    expect(() => validateModule(withAdmin({ listActions: [action] }))).not.toThrow()
    expect(adminPartsView({ listActions: [action] } as ModuleAdmin, file => file, false).listActions).toEqual([action])
    // A link elsewhere, or one that runs a component, is refused.
    expect(() => validateModule(withAdmin({ listActions: [{ ...action, to: '/settings' }] }))).toThrow(/list action "Import"/)
    expect(() => validateModule(withAdmin({ listActions: [{ ...action, file: 'admin/Import.vue' }] }))).toThrow(/Unrecognized key: "file"/)
    // Shown on the list, never a place that runs code there: not in the places the install lists.
    expect(adminPlacesOf({ listActions: [action] } as ModuleAdmin)).toEqual({})
  })

  it('takes the entry editor\'s actions and chips and the entry list\'s columns, on core\'s or its own collections (E4 point 3)', () => {
    const action = { id: 'schedule', file: 'admin/Schedule.vue', requires: 'slot-test.read' }
    const chip = { id: 'review', file: 'admin/ReviewChip.vue', requires: 'collections.slot-test-notes.read', collections: ['slot-test-notes'] }
    const column = { id: 'outdated', label: 'Translations', route: '/outdated', requires: 'slot-test.read', filter: { label: 'Out of date', options: [{ value: 'outdated', label: 'Out of date' }] } }
    expect(() => validateModule(withAdmin({ entryActions: [action], entryChips: [chip], entryColumns: [column] }))).not.toThrow()
    const admin = { entryActions: [action], entryChips: [chip], entryColumns: [column] } as ModuleAdmin
    expect(adminFilesOf(admin)).toEqual(['admin/Schedule.vue', 'admin/ReviewChip.vue'])
    expect(adminPlacesOf(admin)).toEqual({ entryActions: ['schedule'], entryChips: ['review'], entryColumns: ['outdated'] })
    const view = adminPartsView(admin, file => `/m/${file}`, false)
    // No collections: every collection with drafts.
    expect(view.entryActions).toEqual([{ id: 'schedule', requires: 'slot-test.read', collections: [], module: '/m/admin/Schedule.vue' }])
    expect(view.entryChips).toEqual([{ id: 'review', requires: 'collections.slot-test-notes.read', collections: ['slot-test-notes'], module: '/m/admin/ReviewChip.vue' }])
    expect(view.entryColumns).toEqual([{ ...column, collections: [] }])

    // Another module's collection or action, a route that is no route of the module, a repeat, a column with a file.
    expect(() => validateModule(withAdmin({ entryActions: [{ ...action, collections: ['other-notes'] }] }))).toThrow(/entry action "schedule": "other-notes" is not one of core's collections/)
    expect(() => validateModule(withAdmin({ entryChips: [{ ...chip, requires: 'other-plugin.read' }] }))).toThrow(/entry chip "review"/)
    expect(() => validateModule(withAdmin({ entryColumns: [{ ...column, route: '/../accounts' }] }))).toThrow(/the route of entry column "outdated"/)
    expect(() => validateModule(withAdmin({ entryActions: [action, action] }))).toThrow(/entry action "schedule" is declared twice/)
    expect(() => validateModule(withAdmin({ entryColumns: [{ ...column, file: 'admin/Column.vue' }] }))).toThrow(/Unrecognized key: "file"/)
    expect(() => validateModule(withAdmin({ entryColumns: [{ ...column, filter: { label: 'Twice', options: [{ value: 'a', label: 'A' }, { value: 'a', label: 'B' }] } }] }))).toThrow(/filter option of entry column "outdated" "a" is declared twice/)
    expect(() => validateModule(withAdmin({ entryChips: [{ ...chip, collections: [] }] }))).toThrow(/admin\.entryChips\.0\.collections/)
  })

  it.each([
    ['a column without a filter', { id: 'plain', label: 'Plain', route: '/plain', requires: 'slot-test.read' }],
    ['a column with a filter of distinct options', { id: 'plain', label: 'Plain', route: '/plain', requires: 'slot-test.read', filter: { label: 'State', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] } }]
  ])('accepts %s', (_name, column) => {
    expect(() => validateModule(withAdmin({ entryColumns: [column] }))).not.toThrow()
  })

  it('refuses a key it does not know, at every level, instead of ignoring it', () => {
    expect(() => validateModule(withAdmin({ widget: [widget] }))).toThrow(/admin: Unrecognized key: "widget"/)
    expect(() => validateModule(withAdmin({ widgets: [{ ...widget, requries: 'content.read' }] }))).toThrow(/admin\.widgets\.0: Unrecognized key: "requries"/)
    expect(() => validateModule(withAdmin({ panels: [{ ...panel, editable: true }] }))).toThrow(/admin\.panels\.0: Unrecognized key: "editable"/)
    expect(() => validateModule(withAdmin({ sidebar: { group: { label: 'X', colour: 'red' }, entries: [] } }))).toThrow(/admin\.sidebar/)
  })

  it('refuses a settings section with requires: plugin configuration is for admins only, whatever the plugin says', () => {
    expect(() => validateModule(withAdmin({ settings: [{ ...section, requires: 'content.read' }] }))).toThrow(/admin\.settings\.0: Unrecognized key: "requires"/)
  })

  it('refuses a widget or panel without requires: nothing shows to everyone by default', () => {
    const { requires: _widget, ...open } = widget
    const { requires: _panel, ...openPanel } = panel
    expect(() => validateModule(withAdmin({ widgets: [open] }))).toThrow(/admin\.widgets\.0\.requires/)
    expect(() => validateModule(withAdmin({ panels: [openPanel] }))).toThrow(/admin\.panels\.0\.requires/)
  })

  it('refuses ids that are not kebab-case or come twice, sizes it does not know, and files outside the plugin’s folder', () => {
    expect(() => validateModule(withAdmin({ widgets: [{ ...widget, id: 'My Widget' }] }))).toThrow(/admin\.widgets\.0\.id: must be kebab-case/)
    expect(() => validateModule(withAdmin({ widgets: [widget, widget] }))).toThrow(/widget "counts" is declared twice/)
    expect(() => validateModule(withAdmin({ settings: [section, section] }))).toThrow(/settings section "general" is declared twice/)
    expect(() => validateModule(withAdmin({ widgets: [{ ...widget, size: 'huge' }] }))).toThrow(/admin\.widgets\.0\.size/)
    for (const file of ['../other/Widget.vue', '/etc/Widget.vue', 'admin/../../Widget.vue', 'admin/Widget.ts', 'admin\\Widget.vue']) {
      expect(() => validateModule(withAdmin({ widgets: [{ ...widget, file }] })), file).toThrow(/must be a \.vue file inside the plugin's folder/)
    }
    expect(() => validateModule(withAdmin({ widgets: [{ ...widget, file: './admin/Counts.vue' }] }))).not.toThrow()
  })

  it('refuses requires that are another plugin’s, undeclared, or unknown to SHADE', () => {
    expect(() => validateModule(withAdmin({ widgets: [{ ...widget, requires: 'slot-test.manage' }] }))).toThrow(/widget "counts": "slot-test.manage" is not one of the plugin's own actions/)
    expect(() => validateModule(withAdmin({ widgets: [{ ...widget, requires: 'other-plugin.read' }] }))).toThrow(/widget "counts": "other-plugin.read" is neither/)
    expect(() => validateModule(withAdmin({ panels: [{ ...panel, requires: 'collections.other-items.read' }] }))).toThrow(/panel "facts": "collections.other-items.read" is neither/)
    expect(() => validateModule(withAdmin({ panels: [{ ...panel, requires: 'collections.slot-test-notes.approve' }] }))).toThrow(/is neither/)
    expect(() => validateModule(withAdmin({ sidebar: [{ label: 'Home', icon: 'i-lucide-house', to: '/modules/slot-test/home', requires: 'nothing' }] }))).toThrow(/sidebar entry "Home": "nothing" is neither/)
  })

  it('puts panels only beside core’s collections and the plugin’s own', () => {
    expect(() => validateModule(withAdmin({ panels: [{ ...panel, collections: [] }] }))).toThrow(/admin\.panels\.0\.collections/)
    expect(() => validateModule(withAdmin({ panels: [{ ...panel, collections: ['other-items'] }] }))).toThrow(/panel "facts": "other-items" is not one of core's collections or the plugin's own/)
    // Another module's collection (a shop's items) is that module's to put panels beside.
    expect(() => validateModule(withAdmin({ panels: [{ ...panel, collections: ['shop-items'] }] }))).toThrow(/panel "facts": "shop-items" is not one of core's collections or the plugin's own/)
    expect(() => validateModule(withAdmin({ panels: [{ ...panel, collections: ['slot-test-notes', 'slot-test-notes'] }] }))).toThrow(/collection of panel "facts" "slot-test-notes" is declared twice/)
    const own = { collections: [{ slug: 'slot-test-items' } as never], db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'slot-test-items': {} } } }
    expect(() => validateModule(withAdmin({ panels: [{ ...panel, collections: ['slot-test-items'], requires: 'collections.slot-test-items.read' }] }, own))).not.toThrow()
  })

  it('puts a panel that names no collection beside every collection, listed as `*` among its places (E4)', () => {
    const { collections: _named, ...everywhere } = panel
    expect(() => validateModule(withAdmin({ panels: [everywhere] }))).not.toThrow()
    expect(adminPlacesOf({ panels: [everywhere] } as ModuleAdmin)).toEqual({ panels: ['*'] })
    expect(adminPartsView({ panels: [everywhere] } as ModuleAdmin, file => file, false).panels[0]!.collections).toEqual([])
  })

  it('keeps pages and sidebar entries under the plugin’s own paths', () => {
    expect(() => validateModule(withAdmin({ pages: [{ path: '/orders', file: 'admin/Orders.vue' }] }))).toThrow(/admin page "\/orders"/)
    expect(() => validateModule(withAdmin({ sidebar: { group: { label: 'X' }, entries: [{ label: 'Home', icon: 'i-lucide-house', to: '/team', requires: 'slot-test.read' }] } })))
      .toThrow(/sidebar entry "Home" must link under \/modules\/slot-test\//)
    // Nor a path a browser resolves somewhere else: `..`, `.`, `//`, a backslash or an escape.
    const link = (to: string) => withAdmin({ sidebar: [{ label: 'Home', icon: 'i-lucide-house', to, requires: 'slot-test.read' }] })
    for (const to of ['/modules/slot-test/../../accounts', '/modules/slot-test/./home', '/modules/slot-test//home', '/modules/slot-test/%2e%2e/accounts', '/modules/slot-test/..\\accounts', '/modules/slot-test/', '/modules/slot-test/a b']) {
      expect(() => validateModule(link(to)), to).toThrow(/sidebar entry "Home" must link under \/modules\/slot-test\/ without "\." or "\.\." segments/)
    }
    for (const to of ['/modules/slot-test/home', '/modules/slot-test/orders/open/', '/modules/slot-test/orders?status=open', '/modules/slot-test/orders#new']) {
      expect(() => validateModule(link(to)), to).not.toThrow()
    }
    const page = (path: string) => withAdmin({ pages: [{ path, file: 'admin/Home.vue' }] })
    expect(() => validateModule(page('/modules/slot-test/../../accounts'))).toThrow(/admin page "\/modules\/slot-test\/\.\.\/\.\.\/accounts" must be under/)
    expect(() => validateModule(page('/modules/slot-test/orders/:id?'))).not.toThrow()
    // A page may take the whole window (the website editor), and says so with a boolean only.
    expect(() => validateModule(withAdmin({ pages: [{ path: '/modules/slot-test/edit', file: 'admin/Edit.vue', fullScreen: true }] }))).not.toThrow()
    expect(() => validateModule(withAdmin({ pages: [{ path: '/modules/slot-test/edit', file: 'admin/Edit.vue', fullScreen: 'yes' as never }] }))).toThrow()
    const badge = (path: string) => withAdmin({ sidebar: [{ label: 'Home', icon: 'i-lucide-house', to: '/modules/slot-test/home', requires: 'slot-test.read', badge: path }] })
    expect(() => validateModule(badge('/../../accounts/me'))).toThrow(/the badge of sidebar entry "Home" must be a path of one of the plugin's routes/)
    expect(() => validateModule(badge('unread-count'))).toThrow(/the badge of sidebar entry "Home"/)
    expect(() => validateModule(badge('/messages/unread-count'))).not.toThrow()
  })

  it('places a sidebar entry or group in one of the sidebar’s sections, never the Inbox', () => {
    const entry = { label: 'Home', icon: 'i-lucide-house', to: '/modules/slot-test/home', requires: 'slot-test.read' }
    expect(() => validateModule(withAdmin({ sidebar: [{ ...entry, section: 'sales' }] }))).not.toThrow()
    expect(() => validateModule(withAdmin({ sidebar: [{ ...entry, section: 'shop' as never }] }))).toThrow(/admin\.sidebar/)
    expect(() => validateModule(withAdmin({ sidebar: { group: { label: 'X', section: 'shop' as never }, entries: [entry] } }))).toThrow(/admin\.sidebar/)
    expect(() => validateModule(withAdmin({ sidebar: [{ ...entry, section: 'inbox' as never, badge: '/count' }] }))).toThrow(/sidebar entry "Home" may not be in the inbox section: declare what waits as an inbox source/)
    expect(() => validateModule(withAdmin({ sidebar: { group: { label: 'X', section: 'inbox' as never }, entries: [{ ...entry, section: 'content' }] } }))).toThrow(/sidebar group "X" may not be in the inbox section/)
    expect(() => validateModule(withAdmin({ sidebar: [{ ...entry, area: 'settings', section: 'sales' }] }))).toThrow(/sidebar entry "Home" is in the settings area, which has no sections/)
    // A group's section is its entries', unless one names its own; an entry of the settings area takes none.
    const grouped = { sidebar: { group: { label: 'X', section: 'website' }, entries: [entry, { ...entry, to: '/modules/slot-test/b', section: 'content' }, { ...entry, to: '/modules/slot-test/c', area: 'settings' }] } } as ModuleAdmin
    expect(sidebarEntriesOf(grouped).map(item => item.section)).toEqual(['website', 'content', undefined])
  })

  it('checks an inbox source’s routes, link, action and id', () => {
    const source = { id: 'messages', label: 'Messages', icon: 'i-lucide-mail', requires: 'slot-test.read', count: '/messages/unread-count', items: '/messages/inbox', to: '/modules/slot-test/messages' }
    expect(() => validateModule(withAdmin({ inbox: [source] }))).not.toThrow()
    expect(() => validateModule(withAdmin({ inbox: [{ ...source, count: '/../../accounts/me' }] }))).toThrow(/the count of inbox source "messages" must be a path of one of the plugin's routes/)
    expect(() => validateModule(withAdmin({ inbox: [{ ...source, items: 'inbox' }] }))).toThrow(/the items of inbox source "messages" must be a path of one of the plugin's routes/)
    expect(() => validateModule(withAdmin({ inbox: [{ ...source, to: '/accounts' }] }))).toThrow(/inbox source "messages" must link under \/modules\/slot-test\//)
    expect(() => validateModule(withAdmin({ inbox: [{ ...source, requires: 'other.read' }] }))).toThrow(/inbox source "messages": "other.read" is neither/)
    expect(() => validateModule(withAdmin({ inbox: [source, source] }))).toThrow(/inbox source "messages"/)
    expect(() => validateModule(withAdmin({ inbox: [{ ...source, extra: true } as never] }))).toThrow(/admin\.inbox/)
    expect(adminPartsView({ inbox: [source] } as ModuleAdmin, file => file, false).inbox).toEqual([source])
    expect(adminPlacesOf({ inbox: [source] } as ModuleAdmin)).toEqual({})
  })

  it('keeps only an inbox source’s items of the right shape that open one of its pages', () => {
    const item = { id: 'a', title: 'Ada', detail: 'Contact form', at: '2026-11-27T10:00:00.000Z', to: '/modules/slot-test/messages/a' }
    expect(inboxItemsOf({ items: [item] }, 'slot-test')).toEqual([item])
    expect(inboxItemsOf({ items: [{ ...item, detail: undefined }] }, 'slot-test')).toEqual([{ id: 'a', title: 'Ada', at: item.at, to: item.to }])
    // Another place, a broken date, an empty title, no list at all: left out.
    expect(inboxItemsOf({ items: [{ ...item, to: '/accounts' }, { ...item, to: '/modules/slot-test/../../accounts' }, { ...item, at: 'today' }, { ...item, title: ' ' }] }, 'slot-test')).toEqual([])
    expect(inboxItemsOf({ items: 'nope' }, 'slot-test')).toEqual([])
    expect(inboxItemsOf(null, 'slot-test')).toEqual([])
    expect(inboxItemsOf({ items: Array.from({ length: 30 }, (_, index) => ({ ...item, id: String(index) })) }, 'slot-test')).toHaveLength(20)
    // Core's own: any admin route, never another site.
    expect(inboxItemsOf({ items: [{ ...item, to: '/ai-changes?entry=1' }] }, null)).toHaveLength(1)
    expect(inboxItemsOf({ items: [{ ...item, to: '//evil.example' }, { ...item, to: 'https://evil.example' }, { ...item, to: '/a/../b' }] }, null)).toEqual([])
  })

  it('checks a search source’s route, action and id', () => {
    const source = { id: 'messages', label: 'Messages', icon: 'i-lucide-mail', requires: 'slot-test.read', route: '/messages/search' }
    expect(() => validateModule(withAdmin({ search: [source] }))).not.toThrow()
    expect(() => validateModule(withAdmin({ search: [{ ...source, route: '/../../accounts' }] }))).toThrow(/the route of search source "messages" must be a path of one of the plugin's routes/)
    expect(() => validateModule(withAdmin({ search: [{ ...source, requires: 'other.read' }] }))).toThrow(/search source "messages": "other.read" is neither/)
    expect(() => validateModule(withAdmin({ search: [source, source] }))).toThrow(/search source "messages"/)
    expect(() => validateModule(withAdmin({ search: [{ ...source, to: '/modules/slot-test/messages' } as never] }))).toThrow(/admin\.search/)
    expect(adminPartsView({ search: [source] } as ModuleAdmin, file => file, false).search).toEqual([source])
    expect(adminPlacesOf({ search: [source] } as ModuleAdmin)).toEqual({})
  })

  it('keeps only a search source’s items of the right shape that open one of its pages, at most five', () => {
    const item = { id: 'a', title: 'Ada', detail: 'Contact form', to: '/modules/slot-test/messages/a' }
    expect(searchItemsOf({ items: [item] }, 'slot-test')).toEqual([item])
    expect(searchItemsOf({ items: [{ ...item, detail: undefined }] }, 'slot-test')).toEqual([{ id: 'a', title: 'Ada', to: item.to }])
    expect(searchItemsOf({ items: [{ ...item, to: '/accounts' }, { ...item, title: '' }, { id: 'b' }] }, 'slot-test')).toEqual([])
    expect(searchItemsOf({ items: Array.from({ length: 9 }, (_, index) => ({ ...item, id: String(index) })) }, 'slot-test')).toHaveLength(5)
    // One left out makes room for the next: five kept after three that may not show.
    const kept = searchItemsOf({ items: [{ ...item, to: '/accounts' }, { id: 'x' }, { ...item, title: '' }, ...Array.from({ length: 7 }, (_, index) => ({ ...item, id: String(index) }))] }, 'slot-test')
    expect(kept.map(found => found.id)).toEqual(['0', '1', '2', '3', '4'])
    expect(searchItemsOf({ items: [{ ...item, to: '/collections/pages/1' }, { ...item, to: '//evil.example' }] }, null)).toEqual([{ ...item, to: '/collections/pages/1' }])
  })

  it('keeps a page’s name from replacing a route of the admin (review P3)', () => {
    const named = (...names: (string | undefined)[]) => withAdmin({ pages: names.map((name, index) => ({ path: `/modules/slot-test/p${index}`, file: 'admin/Home.vue', ...(name === undefined ? {} : { name }) })) })
    for (const name of ['index', 'login', 'settings', 'team', 'other-plugin-page']) {
      expect(() => validateModule(named(name))).toThrow(new RegExp(`its name "${name}" must be "slot-test" or start with "slot-test-"`))
    }
    expect(() => validateModule(named('slot-test', 'slot-test-edit', undefined))).not.toThrow()
    expect(() => validateModule(named('slot-test-a', 'slot-test-a'))).toThrow(/page name/)
  })

  it('reads the plugin’s admin texts from a folder inside its own', () => {
    for (const locales of ['../other/locales', '/etc/locales', 'admin/../../locales', '..', 'admin\\locales', 'C:/locales']) {
      expect(() => validateModule(withAdmin({ locales })), locales).toThrow(/admin\.locales: must be a folder inside the plugin's folder/)
    }
    for (const locales of ['admin/locales', './admin/locales', 'src/admin/locales/']) expect(() => validateModule(withAdmin({ locales })), locales).not.toThrow()
  })

  it('lists every problem at once, and a load with one bad part registers nothing', async () => {
    const bad = withAdmin({ widgets: [{ ...widget, requires: 'nothing' }], panels: [{ ...panel, collections: ['pages'] }] })
    expect(() => validateModule(bad)).toThrow(/widget "counts"[\s\S]*panel "facts"/)
    await expect(loadModules([bad], { db: unusedDb, migrate: false })).rejects.toThrow(/slot-test/)
    expect(moduleHasAdminPart('slot-test', 'widget', 'counts')).toBe(false)
  })

  it('leaves admin parts to plugins with full access: an uploaded plugin may not have them', () => {
    const uploaded = { name: 'uploaded-slots', version: '1.0.0', description: 'Test' }
    for (const admin of [{ widgets: [widget] }, { panels: [panel] }, { settings: [section] }, { sidebar: { group: { label: 'X' }, entries: [] } }]) {
      expect(() => setUntrustedModules([{ ...uploaded, admin } as ShadeModule]), Object.keys(admin)[0]).toThrow(/an untrusted plugin may not have admin|admin needs the adminPlaces capability, which needs a trusted plugin/)
    }
    setUntrustedModules([])
  })

  it('asks no new consent: its parts run in the admin with the editor’s own rights, so they are listed for information only', () => {
    const plain = derivedCapabilities(withAdmin({}))
    expect(asksForMore(plain, derivedCapabilities(withAdmin({ widgets: [widget], panels: [panel], settings: [section] })))).toEqual([])
  })
})

describe('the admin parts the server knows of', () => {
  it('knows the loaded plugins’ widgets, panels and settings sections, and nothing else', async () => {
    await loadModules([slotProbe], { db: unusedDb, migrate: false })
    expect(moduleHasAdminPart('slot-probe', 'widget', 'broken')).toBe(true)
    expect(moduleHasAdminPart('slot-probe', 'panel', 'facts')).toBe(true)
    expect(moduleHasAdminPart('slot-probe', 'settings', 'general')).toBe(true)
    expect(moduleHasAdminPart('slot-probe', 'panel', 'broken')).toBe(true)
    expect(moduleHasAdminPart('slot-probe', 'settings', 'broken')).toBe(true)
    expect(moduleHasAdminPart('slot-probe', 'panel', 'everyone')).toBe(false)
    expect(moduleHasAdminPart('slot-probe', 'widget', 'made-up')).toBe(false)
    expect(moduleHasAdminPart('made-up', 'widget', 'broken')).toBe(false)
    // Switched off, its parts are nowhere in the admin: a report of one is made up.
    setInstalledModuleSwitch(['slot-probe'], [])
    expect(moduleHasAdminPart('slot-probe', 'widget', 'broken')).toBe(false)
    setInstalledModuleSwitch(['slot-probe'], ['slot-probe'])
    expect(moduleHasAdminPart('slot-probe', 'widget', 'broken')).toBe(true)
    setInstalledModuleSwitch([], [])
    await loadModules([], { db: unusedDb, migrate: false })
  })

  it('compiles every screen part like a page, each file once', () => {
    expect(adminFilesOf(slotProbe.admin).sort()).toEqual([
      'admin/AdminsWidget.vue', 'admin/BrokenPanel.vue', 'admin/BrokenSettings.vue', 'admin/BrokenWidget.vue', 'admin/EveryoneWidget.vue', 'admin/FactsPanel.vue',
      'admin/FormPage.vue', 'admin/SettingsSection.vue'
    ])
    expect(adminFilesOf({ widgets: [widget, { ...widget, id: 'again' }] as never })).toEqual(['admin/Counts.vue'])
  })

  it('hands every signed-in editor the widgets and panels, and settings sections to admins only', async () => {
    await loadModules([slotProbe], { db: unusedDb, migrate: false })
    const loaded: LoadedModulePackage[] = [{ plugin: slotProbe, pkg: { name: 'slot-probe', version: '0.1.0', files: {} } as never }]
    const as = (actor: Actor | null): ServiceContext => ({ actor } as ServiceContext)
    const admin = modulePackagesAdmin(as({ id: 'a', role: 'admin', name: 'Ada' }), loaded)[0]!
    expect(admin.widgets.map(part => part.id)).toEqual(['everyone', 'admins', 'broken'])
    expect(admin.widgets[0]).toEqual({ id: 'everyone', label: 'slotProbe.widgets.everyone', requires: 'content.read', size: 'medium', sizes: ['small', 'medium', 'wide'], inDefault: true, settings: [], module: '/api/packages/server/slot-probe/0.1.0/admin-dist/admin/EveryoneWidget.mjs' })
    expect(admin.panels[0]).toEqual({ id: 'facts', label: 'slotProbe.panel', requires: 'slot-probe.read', collections: ['slot-probe-notes'], module: '/api/packages/server/slot-probe/0.1.0/admin-dist/admin/FactsPanel.mjs' })
    expect(admin.panels.map(part => part.id)).toEqual(['facts', 'broken'])
    expect(admin.settings.map(part => part.id)).toEqual(['general', 'broken'])
    expect(admin.sidebarGroup).toEqual({ label: 'slotProbe.group', icon: 'i-lucide-flask-round' })
    expect(admin.sidebar.map(entry => entry.to)).toEqual(['/modules/slot-probe/form'])

    const editor = modulePackagesAdmin(as({ id: 'e', role: 'editor', name: 'Eva' }), loaded)[0]!
    expect(editor.widgets.length).toBe(3)
    expect(editor.settings).toEqual([])
    // A custom role may read the Settings screen, never a module's configuration (modules.* stays with admins).
    const custom = modulePackagesAdmin(as({ id: 'c', role: 'editor', name: 'Cas', customRole: 'settings-reader' }), loaded)[0]!
    expect(custom.settings).toEqual([])
    expect(() => modulePackagesAdmin(as(null), loaded)).toThrow(/Unauthorized/)
    await loadModules([], { db: unusedDb, migrate: false })
  })

  it('gives a plugin without a group of its own none, and every part a default size', () => {
    expect(adminPartsView({ sidebar: [], widgets: [widget] as never }, file => file, true)).toEqual({
      sidebarGroup: null,
      // A module's defaults (decision 0012 point 22): every size, in the default layout, no settings.
      widgets: [{ id: 'counts', label: 'Counts', requires: 'slot-test.read', size: 'small', sizes: ['small', 'medium', 'wide'], inDefault: true, settings: [], module: 'admin/Counts.vue' }],
      panels: [],
      contactPanels: [],
      organisationPanels: [],
      settings: [],
      listActions: [],
      entryActions: [],
      entryChips: [],
      entryColumns: [],
      inbox: [],
      search: []
    })
  })
})

describe('frames in the admin (the adminFrames slot, decision 0012)', () => {
  const plugin = (name: string, adminFrames: unknown): ShadeModule => ({ name, version: '1.0.0', description: 'Test', adminFrames: adminFrames as ShadeModule['adminFrames'] })
  const ctx = { db: unusedDb, actor: null, via: 'admin' } as unknown as ServiceContext

  afterEach(async () => {
    await loadModules([], { db: unusedDb, migrate: false })
    setInstalledModuleSwitch([], [])
  })

  it('takes the origins that the plugins that are on name, asked as each plugin, and only http(s) origins', async () => {
    const asked: (string | null)[] = []
    await loadModules([
      plugin('framer', async (own: ServiceContext) => {
        asked.push(moduleOfContext(own))
        return ['https://preview.example.org', 'https://preview.example.org/', 'http://localhost:4321', 'javascript:alert(1)', 'https://x.test/a-path', 'data:text/html,x', '*']
      }),
      plugin('broken-framer', async () => {
        throw new Error('No settings yet')
      }),
      plugin('off-framer', async () => ['https://off.test'])
    ], { db: unusedDb, migrate: false })
    setInstalledModuleSwitch(['framer', 'broken-framer', 'off-framer'], ['framer', 'broken-framer'])
    expect(await adminFrameOrigins(ctx)).toEqual(['http://localhost:4321', 'https://preview.example.org'])
    expect(asked).toEqual(['framer'])
    expect(derivedCapabilities(plugin('framer', async () => [])).allowedSources?.lines).toEqual(['admin frame (from its settings)'])
    expect(() => validateModule(plugin('framer', ['https://preview.example.org']))).toThrow('adminFrames must be a function (ctx) giving origins')
  })
})
