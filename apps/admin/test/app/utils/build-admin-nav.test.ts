import type { NavigationMenuItem } from '@nuxt/ui'
import { describe, expect, it } from 'vitest'
import type { NavSection } from '@shadestack/core/collections'
import type { AdminNavEntry, SettingsGroup } from '../../../app/utils/admin-nav.ts'
import { bottomTabOf, buildAdminNav, INBOX_SCREEN, inSettingsArea, placeOf, SETTINGS_HOME, siteLink, topBarOf, type AdminNavInput, type InboxSource } from '../../../app/utils/build-admin-nav.ts'

type Extra = Partial<Pick<AdminNavEntry, 'order' | 'requires' | 'orManagesTeam' | 'badge' | 'inSidebar' | 'feature' | 'keywords'>>
const place = (to: string, extra: Extra) => ({ order: 10, label: `nav${to.replace(/\//g, '.')}`, icon: 'i-lucide-dot', to, ...extra })
const workEntry = (to: string, section: Exclude<NavSection, 'inbox'> | 'foot', extra: Extra = {}): AdminNavEntry => ({ section, ...place(to, extra) })
const settingsEntry = (to: string, settings: SettingsGroup, extra: Extra = {}): AdminNavEntry => ({ settings, ...place(to, extra) })

/** Whether `action` is one of `refused`: a team member who may do everything else. */
const allBut = (...refused: string[]) => (action: string) => !refused.includes(action)

/** What waits: core's AI changes and a plugin's messages. */
const inboxSources: InboxSource[] = [
  { key: 'core:ai-changes', plugin: null, label: 'nav.ai-changes', icon: 'i-lucide-sparkles', requires: 'ai.review', count: '/api/ai-changes/count', items: '/api/ai-changes/inbox', to: '/ai-changes', feature: 'ai' },
  { key: 'greeter:messages', plugin: 'greeter', label: 'Messages', icon: 'i-lucide-mail', requires: 'greeter.read', count: '/api/plugins/greeter/count', items: '/api/plugins/greeter/inbox', to: '/plugins/greeter/inbox' }
]

const core: AdminNavEntry[] = [
  workEntry('/ai-changes', 'content', { order: 21, requires: 'ai.review', badge: '/api/ai-changes/count' }),
  workEntry('/trash', 'foot'),
  workEntry('/media', 'content', { order: 10, requires: 'media.read', feature: 'media' }),
  workEntry('/changes', 'content', { inSidebar: false }),
  workEntry('/organisations', 'customers', { order: 20, requires: 'accounts.organisations.read' }),
  workEntry('/contacts', 'customers', { requires: 'private.read' }),
  settingsEntry('/settings', 'business', { requires: 'settings.read' }),
  settingsEntry('/team', 'team', { requires: 'team.read', orManagesTeam: true }),
  settingsEntry('/plugins', 'plugins', { requires: 'plugins.manage' }),
  settingsEntry('/audit', 'records', { requires: 'audit.read' })
]

function input(overrides: Partial<AdminNavInput> = {}): AdminNavInput {
  return {
    core,
    offFeatures: [],
    collectionGroups: [
      { label: 'Website', collections: [{ slug: 'pages', labels: { plural: 'Pages' } }, { slug: 'posts', labels: { plural: 'Posts' } }] },
      { label: 'Secret', collections: [{ slug: 'hidden', labels: { plural: 'Hidden' } }] }
    ],
    pluginSidebar: [
      { plugin: 'greeter', label: 'greeter.inbox', icon: 'i-lucide-mail', to: '/plugins/greeter/inbox', requires: 'greeter.read' },
      { plugin: 'site-tools', group: { label: 'Website', icon: 'i-lucide-globe' }, label: 'Redirects', icon: 'i-lucide-route', to: '/plugins/site-tools/redirects', requires: 'site-tools.read' },
      { plugin: 'greeter', area: 'settings', label: 'Greeter keys', icon: 'i-lucide-key', to: '/plugins/greeter/keys', requires: 'plugins.manage' }
    ],
    catalog: [
      { name: 'greeter', enabled: true, settings: null },
      { name: 'mailer', enabled: true, settings: { fields: [], values: {}, secrets: {}, updatedAt: null } },
      { name: 'sleeper', enabled: false, settings: { fields: [], values: {}, secrets: {}, updatedAt: null } }
    ],
    settingsSectionPlugins: ['greeter'],
    pluginPages: [{ plugin: 'boxed', slug: 'setup', title: { en: 'Boxed setup', nl: 'Boxed instellen' }, icon: 'i-lucide-box' }],
    badges: { '/ai-changes': 3 },
    inboxSources,
    inboxCounts: { 'core:ai-changes': 3, 'greeter:messages': 2 },
    can: allBut('collections.hidden.read'),
    managesTeam: false,
    texts: { t: key => `«${key}»`, has: key => key.includes('.') && !key.includes(' ') },
    locale: 'en',
    pluginTitle: name => name.charAt(0).toUpperCase() + name.slice(1),
    onSelect: () => {},
    ...overrides
  }
}

const labels = (items: NavigationMenuItem[]): unknown[] => items.map(item => item.children ? [item.label, item.value === 'section:more' ? item.children.map(group => [group.label, group.children?.map((child: NavigationMenuItem) => child.label)]) : item.children.map(child => child.label)] : item.label)

describe('the admin’s navigation', () => {
  it('builds the work sidebar: Home, each section that holds something, in order, then More', () => {
    expect(labels(buildAdminNav(input()).work)).toEqual([
      '«app.nav.home»',
      // The Inbox: one row of its own, with no heading above it.
      '«app.nav.sections.inbox»',
      // Content and Customers are one row each with their links inside (a view of their own).
      ['«app.nav.sections.content»', ['Website', '«nav.media»', '«nav.ai-changes»']],
      ['«app.nav.sections.customers»', ['«nav.contacts»', '«nav.organisations»']],
      // A plugin with no section: under its title in the shared More row, even when it has one entry.
      ['«app.nav.more»', [['Greeter', ['«greeter.inbox»']]]]
    ])
  })

  it('lists a collection or a plugin’s entry that names a section under that section, after core’s screens there', () => {
    const work = labels(buildAdminNav(input({
      collectionGroups: [
        { label: 'Shop', collections: [{ slug: 'products', labels: { plural: 'Products' }, admin: { section: 'sales' } }] },
        { label: 'Website', collections: [{ slug: 'pages', labels: { plural: 'Pages' } }, { slug: 'posts', labels: { plural: 'Posts' }, admin: { section: 'website' } }] }
      ],
      pluginSidebar: [
        { plugin: 'greeter', label: 'greeter.inbox', icon: 'i-lucide-mail', to: '/plugins/greeter/inbox', requires: 'greeter.read', badge: '/api/plugins/greeter/count', section: 'customers' },
        { plugin: 'till', label: 'Orders', icon: 'i-lucide-receipt', to: '/plugins/till/orders', requires: 'till.read', section: 'sales' },
        { plugin: 'till', label: 'Till keys', icon: 'i-lucide-key', to: '/plugins/till/keys', requires: 'till.read', area: 'settings' },
        { plugin: 'loose', label: 'Loose', icon: 'i-lucide-dot', to: '/plugins/loose/one', requires: 'loose.read' }
      ]
    })).work)
    expect(work).toEqual([
      '«app.nav.home»',
      '«app.nav.sections.inbox»',
      // A group whose collections are all elsewhere is gone; one of a single link is that link.
      ['«app.nav.sections.content»', ['Pages', '«nav.media»', '«nav.ai-changes»']],
      ['«app.nav.sections.customers»', ['«nav.contacts»', '«nav.organisations»', '«greeter.inbox»']],
      // Every other section is a row with its links inside too.
      ['«app.nav.sections.sales»', ['Products', 'Orders']],
      ['«app.nav.sections.website»', ['Posts']],
      // A plugin entry without a section: in More, under the plugin’s title.
      ['«app.nav.more»', [['Loose', ['Loose']]]]
    ])
  })

  it('pins the Trash and the Settings link to the foot, out of the sections', () => {
    const nav = buildAdminNav(input())
    expect(nav.foot.map(item => [item.label, item.to])).toEqual([['«nav.trash»', '/trash'], ['«app.nav.settingsArea»', SETTINGS_HOME]])
    expect(nav.work.some(item => item.to === '/trash')).toBe(false)
    // Nothing in the settings area to open: no Settings link.
    expect(buildAdminNav(input({ can: () => false })).foot.map(item => item.to)).toEqual(['/trash'])
  })

  it('leaves out a section with nothing this team member may open', () => {
    const work = labels(buildAdminNav(input({ can: allBut('private.read', 'accounts.organisations.read') })).work)
    const names = work.map(item => (Array.isArray(item) ? item[0] : item))
    expect(names).not.toContain('«app.nav.sections.customers»')
    expect(names).toContain('«app.nav.sections.content»')
    // The vocabulary’s other sections hold nothing yet here.
    expect(names.filter(item => typeof item === 'string' && item.startsWith('«app.nav.sections.'))).toEqual(['«app.nav.sections.inbox»', '«app.nav.sections.content»'])
  })

  it('has a row for every section that holds something, each with its icon, and no More row while no plugin page lacks a section', () => {
    const work = buildAdminNav(input({
      collectionGroups: [{ label: 'Shop', collections: [{ slug: 'products', labels: { plural: 'Products' }, admin: { section: 'sales' } }] }],
      pluginSidebar: [
        { plugin: 'till', label: 'Slots', icon: 'i-lucide-clock', to: '/plugins/till/slots', requires: 'till.read', section: 'bookings' },
        { plugin: 'stats', label: 'Visits', icon: 'i-lucide-chart-line', to: '/plugins/stats/visits', requires: 'stats.read', section: 'insights' }
      ]
    })).work
    expect(work.filter(item => item.value).map(item => [item.value, item.icon])).toEqual([
      ['section:content', 'i-lucide-files'],
      ['section:customers', 'i-lucide-users'],
      ['section:sales', 'i-lucide-shopping-bag'],
      ['section:bookings', 'i-lucide-calendar-days'],
      ['section:insights', 'i-lucide-chart-no-axes-column']
    ])
    expect(work.some(item => item.value === 'section:more')).toBe(false)
  })

  it('shares one More row between plugins with no section, a group each, and hides it when a plugin may not be used', () => {
    const pluginSidebar: AdminNavInput['pluginSidebar'] = [
      { plugin: 'loose', label: 'Loose one', icon: 'i-lucide-dot', to: '/plugins/loose/one', requires: 'loose.read' },
      { plugin: 'loose', label: 'Loose two', icon: 'i-lucide-dot', to: '/plugins/loose/two', requires: 'loose.read' },
      { plugin: 'other', group: { label: 'Other things', icon: 'i-lucide-box' }, label: 'Other one', icon: 'i-lucide-dot', to: '/plugins/other/one', requires: 'other.read' }
    ]
    const more = buildAdminNav(input({ pluginSidebar })).work.find(item => item.value === 'section:more')
    expect(more?.icon).toBe('i-lucide-ellipsis')
    expect(more?.children?.map(group => [group.label, group.children?.map((child: NavigationMenuItem) => child.to)])).toEqual([
      ['Loose', ['/plugins/loose/one', '/plugins/loose/two']],
      ['Other things', ['/plugins/other/one']]
    ])
    expect(buildAdminNav(input({ pluginSidebar, can: allBut('loose.read', 'other.read') })).work.some(item => item.value === 'section:more')).toBe(false)
    // Search still finds every page in it.
    const found = buildAdminNav(input({ pluginSidebar })).search.flatMap(group => (group.items ?? []).map(item => item.to))
    expect(found).toEqual(expect.arrayContaining(['/plugins/loose/two', '/plugins/other/one']))
  })

  it('counts new items next to their entry', () => {
    const content = buildAdminNav(input()).work.find(item => item.value === 'section:content')
    const aiChanges = content?.children?.find(item => item.to === '/ai-changes')
    expect(aiChanges?.badge).toBe('3')
  })

  it('marks a section or group that holds a count above nought, at any depth, and no other', () => {
    const waiting = (badges: Record<string, number>) => buildAdminNav(input({ badges })).work
      .filter(item => item.children?.length).map(item => [item.value, 'waiting' in item])
    expect(waiting({ '/ai-changes': 3 })).toEqual([['section:content', true], ['section:customers', false], ['section:more', false]])
    expect(waiting({ '/contacts': 1 })).toEqual([['section:content', false], ['section:customers', true], ['section:more', false]])
    expect(waiting({ '/ai-changes': 0 })).toEqual([['section:content', false], ['section:customers', false], ['section:more', false]])
    // A count on a plugin’s page in More marks the More row.
    expect(waiting({ '/plugins/greeter/inbox': 2 })).toEqual([['section:content', false], ['section:customers', false], ['section:more', true]])
    // The Inbox row is not marked: it keeps its own number.
    expect(buildAdminNav(input({ badges: { '/ai-changes': 3 } })).work.find(item => item.to === '/inbox')).not.toHaveProperty('waiting')
  })

  it('leaves out what the team member may not do, a collection group with nothing to read and empty headings', () => {
    const work = buildAdminNav(input({ can: allBut('ai.review', 'greeter.read', 'collections.hidden.read', 'media.read') })).work
    expect(labels(work)).not.toContain('«app.nav.sections.inbox»')
    expect(work.some(item => item.to === '/media')).toBe(false)
    expect(work.some(item => item.label === 'Secret')).toBe(false)
  })

  it('drops the entries of a core feature that is switched off', () => {
    const nav = buildAdminNav(input({ offFeatures: ['media'] }))
    expect(nav.work.some(item => item.to === '/media')).toBe(false)
    expect(nav.core.some(item => item.to === '/media')).toBe(false)
  })

  it('shows Team to a team member whose role manages others, without the action', () => {
    const nav = buildAdminNav(input({ can: allBut('team.read'), managesTeam: true }))
    expect(nav.settingsGroups.find(group => group.group === 'team')?.links.map(link => link.to)).toEqual(['/team'])
    expect(buildAdminNav(input({ can: allBut('team.read') })).settingsGroups.some(group => group.group === 'team')).toBe(false)
  })

  it('lists in Plugins the settings of each plugin that is on, untrusted plugins’ pages and plugins’ settings entries', () => {
    const plugins = buildAdminNav(input({ locale: 'nl' })).settingsGroups.find(group => group.group === 'plugins')
    expect(plugins?.links.map(link => [link.label, link.to])).toEqual([
      ['«nav.plugins»', '/plugins'],
      ['Greeter', '/plugin-settings/greeter'],
      ['Mailer', '/plugin-settings/mailer'],
      ['Boxed instellen', '/plugin-pages/boxed/setup'],
      ['Greeter keys', '/plugins/greeter/keys']
    ])
  })

  it('builds the settings menu in its groups’ order, with All settings, and leads Settings to the settings home', () => {
    const nav = buildAdminNav(input())
    expect(nav.settingsGroups.map(group => group.group)).toEqual(['business', 'team', 'plugins', 'records'])
    expect(nav.settingsMenu.slice(0, 2).map(item => item.to)).toEqual(['/', SETTINGS_HOME])
    expect(nav.settingsMenu.filter(item => item.type === 'label').map(item => item.label)).toEqual(['«app.nav.groups.business»', '«app.nav.groups.team»', '«app.nav.groups.plugins»', '«app.nav.groups.records»'])
    expect(nav.settingsHome).toBe(SETTINGS_HOME)
    expect(nav.foot.find(item => item.label === '«app.nav.settingsArea»')?.to).toBe(SETTINGS_HOME)
    const none = buildAdminNav(input({ can: () => false }))
    expect(none.settingsHome).toBeUndefined()
    expect(none.settingsMenu.some(item => item.to === SETTINGS_HOME)).toBe(false)
  })

  it('gives the settings home each group’s links as cards, Your business also General’s own sections', () => {
    const groups = buildAdminNav(input()).settingsGroups
    expect(groups.find(group => group.group === 'business')?.cards.map(card => card.to)).toEqual(expect.arrayContaining(['/settings', '/settings#languages', '/settings#retention']))
    expect(groups.find(group => group.group === 'business')?.links.map(link => link.to)).toEqual(['/settings'])
    const team = groups.find(group => group.group === 'team')!
    expect(team.cards).toEqual(team.links)
  })

  it('searches every screen of both places, the screens reached another way and the site’s settings cards', () => {
    const search = buildAdminNav(input()).search
    const work = search.find(group => group.id === 'work')!.items!.map(item => item.to)
    expect(work).toEqual(expect.arrayContaining(['/', '/ai-changes', '/collections/pages', '/plugins/site-tools/redirects', '/changes', '/contacts', '/trash']))
    const site = search.find(group => group.id === 'settings-business')!.items!.map(item => item.to)
    expect(site).toEqual(expect.arrayContaining(['/settings', '/settings#retention', '/settings#security-alerts']))
    const reader = buildAdminNav(input({ can: allBut('settings.read') })).search
    expect(reader.some(group => group.id === 'settings-business')).toBe(false)
  })

  it('closes the phone’s menu when a link is chosen', () => {
    let closed = 0
    const nav = buildAdminNav(input({
      onSelect: () => {
        closed++
      }
    }))
    for (const item of [nav.work[0]!, nav.foot[0]!, nav.foot[1]!, nav.settingsMenu[0]!, nav.settingsGroups[0]!.links[0]!]) (item.onSelect as () => void)()
    expect(closed).toBe(5)
  })
})

describe('the settings area', () => {
  const groups = buildAdminNav(input()).settingsGroups

  it('holds its home, its entries’ screens and those under them, and plugins’ settings and pages', () => {
    expect(inSettingsArea(SETTINGS_HOME, groups)).toBe(true)
    expect(inSettingsArea('/team', groups)).toBe(true)
    expect(inSettingsArea('/audit/42', groups)).toBe(true)
    expect(inSettingsArea('/plugin-settings/mailer', groups)).toBe(true)
    expect(inSettingsArea('/plugin-pages/boxed/setup', groups)).toBe(true)
  })

  it('leaves plugins’ own work pages under /plugins in work', () => {
    expect(inSettingsArea('/plugins', groups)).toBe(true)
    expect(inSettingsArea('/plugins/greeter/inbox', groups)).toBe(false)
    expect(inSettingsArea('/collections/pages', groups)).toBe(false)
    expect(inSettingsArea('/contacts', groups)).toBe(false)
  })
})

describe('what waits', () => {
  it('shows the Inbox as one row with the total of every source the team member may see', () => {
    const row = (overrides: Partial<AdminNavInput> = {}) => buildAdminNav(input(overrides)).work.find(item => item.to === INBOX_SCREEN)
    expect(row()).toMatchObject({ label: '«app.nav.sections.inbox»', icon: 'i-lucide-inbox', badge: '5' })
    expect(row({ can: allBut('greeter.read') })?.badge).toBe('3')
    // Nothing waits: the row stays, without a count; no source to see: no row.
    expect(row({ inboxCounts: {} })).not.toHaveProperty('badge')
    expect(row({ can: allBut('ai.review', 'greeter.read') })).toBeUndefined()
    // A core feature switched off takes its source with it.
    expect(buildAdminNav(input({ offFeatures: ['ai'] })).inbox.map(source => source.key)).toEqual(['greeter:messages'])
  })

  it('names each source in the admin’s language, a plugin’s plain text as it is', () => {
    expect(buildAdminNav(input()).inbox.map(source => [source.key, source.name, source.waiting])).toEqual([['core:ai-changes', '«nav.ai-changes»', 3], ['greeter:messages', 'Messages', 2]])
  })

  it('lists the sources with a count in the bell, each opening the Inbox at it, and nothing while none has one', () => {
    expect(buildAdminNav(input()).waiting).toEqual([
      { label: '«nav.ai-changes»', icon: 'i-lucide-sparkles', to: '/inbox?source=core%3Aai-changes', count: 3 },
      { label: 'Messages', icon: 'i-lucide-mail', to: '/inbox?source=greeter%3Amessages', count: 2 }
    ])
    expect(buildAdminNav(input({ inboxCounts: {} })).waiting).toEqual([])
    expect(buildAdminNav(input({ can: allBut('ai.review') })).waiting.map(item => item.label)).toEqual(['Messages'])
  })
})

describe('the place of a screen', () => {
  const nav = buildAdminNav(input())

  it('names the section or group a screen is in, and the screen above an item of it', () => {
    expect(placeOf('/contacts', nav)).toEqual({ place: '«app.nav.sections.customers»', screen: { label: '«nav.contacts»', to: '/contacts' } })
    expect(placeOf('/contacts/42', nav)).toEqual({ place: '«app.nav.sections.customers»', screen: { label: '«nav.contacts»', to: '/contacts' } })
    expect(placeOf('/collections/pages/7', nav)).toEqual({ place: 'Website', screen: { label: 'Pages', to: '/collections/pages' } })
    // A singleton's link is its form, so its form has no screen above it to go back to.
    const withMenu = buildAdminNav(input({ collectionGroups: [{ label: 'Website', collections: [{ slug: 'menu', labels: { plural: 'Menu' }, singleton: true }] }] }))
    expect(placeOf('/collections/menu/singleton', withMenu)).toEqual({ place: 'Website', screen: { label: 'Menu', to: '/collections/menu/singleton' } })
    expect(placeOf('/audit/1', nav)).toEqual({ place: '«app.nav.groups.records»', screen: { label: '«nav.audit»', to: '/audit' } })
  })

  it('has no place for Home, the settings home or a screen the navigation does not list', () => {
    expect(placeOf('/', nav)).toEqual({})
    expect(placeOf(SETTINGS_HOME, nav)).toEqual({ screen: { label: '«app.nav.allSettings»', to: SETTINGS_HOME } })
    expect(placeOf('/profile', nav)).toEqual({})
  })

  it('never puts a plugin\'s own pages under core\'s Plugins screen', () => {
    expect(placeOf('/plugins/stock/collection', nav)).toEqual({})
    expect(placeOf('/plugins/greeter/inbox/7', nav)).toMatchObject({ screen: { to: '/plugins/greeter/inbox' } })
  })
})

describe('the top bar', () => {
  const withEmail = (can: (action: string) => boolean) => buildAdminNav(input({ core: [...core, settingsEntry('/email', 'business', { requires: 'settings.update' })], can }))
  const messages = { label: 'Messages', to: '/email/messages' }

  it('goes back to the screen the address is under, and from an item to its list', () => {
    expect(topBarOf('/contacts/42', buildAdminNav(input()))).toEqual({ place: '«app.nav.sections.customers»', parent: { label: '«nav.contacts»', to: '/contacts' } })
    expect(topBarOf('/contacts', buildAdminNav(input()))).toEqual({ place: '«app.nav.sections.customers»' })
  })

  it('goes back to the screen a page names, in that screen\'s place, whether the navigation lists it or not', () => {
    // A plugin's screen for one collection goes back to that collection, not to the Plugins screen.
    expect(topBarOf('/plugins/stock/collection', buildAdminNav(input()), { label: 'Posts', to: '/collections/posts' })).toEqual({ place: 'Website', parent: { label: 'Posts', to: '/collections/posts' } })
    // A tab's item goes back to its own tab, with or without the right to the settings tab.
    expect(topBarOf('/email/messages/welcome', withEmail(allBut()), messages)).toEqual({ place: '«app.nav.groups.business»', parent: messages })
    expect(topBarOf('/email/messages/welcome', withEmail(allBut('settings.update')), messages)).toEqual({ parent: messages })
  })

  it('shows no screen above a tab beside its siblings', () => {
    expect(topBarOf('/email/messages', withEmail(allBut()))).toMatchObject({ parent: { to: '/email' } })
    expect(topBarOf('/email/messages', withEmail(allBut()), null)).toEqual({ place: '«app.nav.groups.business»' })
  })
})

describe('the site link', () => {
  it('links to the site only over http or https', () => {
    expect(siteLink('https://voorbeeld.test')).toBe('https://voorbeeld.test')
    expect(siteLink('http://localhost:4321')).toBe('http://localhost:4321')
    expect(siteLink('javascript:alert(1)')).toBeUndefined()
    expect(siteLink('not an address')).toBeUndefined()
    expect(siteLink('')).toBeUndefined()
  })
})

describe('the admin’s search', () => {
  const texts = {
    t: (key: string, values?: Record<string, string>) => (values ? `«${key}» ${Object.values(values).join(' ')}` : key === 'kw.contacts' ? 'customer, client' : `«${key}»`),
    has: (key: string) => key.includes('.') && !key.includes(' ')
  }

  it('finds a screen by its keywords, a core one’s and a plugin’s, each text split at its commas', () => {
    const search = buildAdminNav(input({
      texts,
      core: core.map(entry => entry.to === '/contacts' ? { ...entry, keywords: ['kw.contacts'] } : entry),
      pluginSidebar: [{ plugin: 'greeter', label: 'greeter.inbox', icon: 'i-lucide-mail', to: '/plugins/greeter/inbox', requires: 'greeter.read', keywords: ['letter, post'] }]
    })).search
    const work = search.find(group => group.id === 'work')!.items!
    expect(work.find(item => item.to === '/contacts')).toMatchObject({ keywords: ['customer', 'client'] })
    expect(work.find(item => item.to === '/plugins/greeter/inbox')).toMatchObject({ keywords: ['letter', 'post'] })
    expect(work.find(item => item.to === '/media')).not.toHaveProperty('keywords')
  })

  it('offers to create in each collection the team member may add to, a team member and media, each opening its screen', () => {
    const collectionGroups = [{ label: 'Website', collections: [
      { slug: 'pages', labels: { plural: 'Pages', singular: 'Page' } },
      { slug: 'home', singleton: true, labels: { plural: 'Home', singular: 'Home' } },
      { slug: 'posts', labels: { plural: 'Posts', singular: 'Post' } }
    ] }]
    const create = (can: (action: string) => boolean, offFeatures: string[] = []) =>
      buildAdminNav(input({ texts, collectionGroups, can, offFeatures })).search.find(group => group.id === 'create')?.items
    expect(create(allBut())?.map(item => [item.label, item.to])).toEqual([
      ['«app.search.newEntry» Page', '/collections/pages/new'],
      ['«app.search.newEntry» Post', '/collections/posts/new'],
      ['«app.search.newTeamMember»', '/team?new=1'],
      ['«app.search.uploadMedia»', '/media']
    ])
    expect(create(allBut('collections.posts.create', 'team.manage'), ['media'])?.map(item => item.to)).toEqual(['/collections/pages/new'])
    expect(create(allBut('collections.pages.create', 'collections.posts.create', 'team.manage', 'media.upload'))).toBeUndefined()
  })
})

describe('the phone’s bottom bar', () => {
  const nav = buildAdminNav(input())

  it('opens what the Content section holds, its collection groups with their own', () => {
    expect(labels(nav.content)).toEqual([['Website', ['Pages', 'Posts', 'Redirects']], '«nav.media»', '«nav.ai-changes»'])
    expect(buildAdminNav(input({ can: () => false })).content).toEqual([])
  })

  it('marks the tab of the place a screen is in: Home, the Inbox or Content under any of its screens', () => {
    expect(bottomTabOf('/', nav)).toBe('home')
    expect(bottomTabOf('/inbox', nav)).toBe('inbox')
    expect(bottomTabOf('/collections/pages', nav)).toBe('content')
    expect(bottomTabOf('/collections/pages/p1', nav)).toBe('content')
    expect(bottomTabOf('/plugins/site-tools/redirects', nav)).toBe('content')
    expect(bottomTabOf('/media', nav)).toBe('content')
    // Elsewhere, no tab: the menu holds it.
    expect(bottomTabOf('/contacts', nav)).toBeUndefined()
    expect(bottomTabOf('/mediathing', nav)).toBeUndefined()
  })

  it('takes the longest link that fits, at any depth and without its place on the screen, Content’s or another’s', () => {
    const shop: NavigationMenuItem[] = [{ label: 'Shop', children: [{ label: 'Catalogue', children: [{ label: 'Products', to: '/plugins/shop#products' }] }] }]
    const work: NavigationMenuItem[] = [{ label: 'Content', type: 'label' }, ...shop, { label: 'Sales', type: 'label' }, { label: 'Orders', to: '/plugins/shop/orders' }]
    const nested = { work, settingsMenu: [], content: shop }
    expect(bottomTabOf('/plugins/shop', nested)).toBe('content')
    expect(bottomTabOf('/plugins/shop/products/1', nested)).toBe('content')
    // A longer link outside Content wins: its screens are not Content's.
    expect(bottomTabOf('/plugins/shop/orders', nested)).toBeUndefined()
    expect(bottomTabOf('/plugins/shop/orders/7', nested)).toBeUndefined()
  })
})

describe('the admin’s pinned pages', () => {
  const rows = (nav: ReturnType<typeof buildAdminNav>) => nav.work.map(item => item.to ?? item.value)

  it('shows each pinned page as a flat row under the Inbox, in the order pinned', () => {
    const nav = buildAdminNav(input({ pinned: ['/organisations', '/collections/posts', '/media'] }))
    expect(rows(nav)).toEqual(['/', INBOX_SCREEN, '/organisations', '/collections/posts', '/media', 'section:content', 'section:customers', 'section:more'])
    expect(nav.work.find(item => item.to === '/organisations')).toMatchObject({ label: '«nav.organisations»', icon: 'i-lucide-dot' })
    // The page keeps its place in its section, and its place on the screen is the section's, not the pinned row's.
    expect(labels(nav.work)).toContainEqual(['«app.nav.sections.customers»', ['«nav.contacts»', '«nav.organisations»']])
    expect(placeOf('/organisations', nav).place).toBe('«app.nav.sections.customers»')
  })

  it('leaves out a pin to a page that does not exist, that this team member may not open or that is switched off', () => {
    const pinned = ['/nowhere', '/contacts', '/media', '/plugins/greeter/inbox', INBOX_SCREEN, '/settings#site', '/']
    expect(rows(buildAdminNav(input({ pinned, can: allBut('private.read') })))).toEqual(['/', INBOX_SCREEN, '/media', '/plugins/greeter/inbox', 'section:content', 'section:customers', 'section:more'])
    expect(rows(buildAdminNav(input({ pinned, can: allBut('private.read', 'greeter.read'), offFeatures: ['media'] })))).toEqual(['/', INBOX_SCREEN, 'section:content', 'section:customers'])
  })

  it('puts the pins right after Home when there is no Inbox, and lists each page once in search', () => {
    const nav = buildAdminNav(input({ pinned: ['/media'], inboxSources: [] }))
    expect(rows(nav).slice(0, 3)).toEqual(['/', '/media', 'section:content'])
    expect(nav.search.find(group => group.id === 'work')!.items!.filter(item => item.to === '/media')).toHaveLength(1)
  })

  it('lists the pages that can be pinned, and not the Inbox, Home or a section', () => {
    const nav = buildAdminNav(input())
    expect(nav.pinnable.map(page => page.to)).toEqual(expect.arrayContaining(['/media', '/organisations', '/collections/posts', '/plugins/greeter/inbox']))
    expect(nav.pinnable.map(page => page.to)).not.toContain(INBOX_SCREEN)
    expect(nav.pinnable.map(page => page.to)).not.toContain('/')
    expect(nav.pinnable.map(page => page.to)).not.toContain('/settings')
  })
})
