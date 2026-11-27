import type { NavigationMenuItem } from '@nuxt/ui'
import { describe, expect, it } from 'vitest'
import type { AdminNavEntry } from '../../../app/utils/admin-nav.ts'
import { buildAdminNav, inSettingsArea, type AdminNavInput } from '../../../app/utils/build-admin-nav.ts'

const entry = (to: string, area: AdminNavEntry['area'], group: AdminNavEntry['group'], extra: Partial<AdminNavEntry> = {}): AdminNavEntry => ({
  area, group, order: 10, label: `nav${to.replace(/\//g, '.')}`, icon: 'i-lucide-dot', to, ...extra
})

/** Whether `action` is one of `refused`: a team member who may do everything else. */
const allBut = (...refused: string[]) => (action: string) => !refused.includes(action)

const core: AdminNavEntry[] = [
  entry('/ai-changes', 'work', 'inbox', { requires: 'ai.review', badge: '/api/ai-changes/count' }),
  entry('/trash', 'work', 'content', { order: 20 }),
  entry('/media', 'work', 'content', { order: 10, requires: 'media.read', feature: 'media' }),
  entry('/changes', 'work', 'inbox', { inSidebar: false }),
  entry('/settings', 'settings', 'site', { requires: 'settings.read' }),
  entry('/team', 'settings', 'team', { requires: 'team.read', orManagesTeam: true }),
  entry('/plugins', 'settings', 'plugins', { requires: 'plugins.manage' }),
  entry('/audit', 'settings', 'records', { requires: 'audit.read' })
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
    can: allBut('collections.hidden.read'),
    managesTeam: false,
    texts: { t: key => `«${key}»`, has: key => key.includes('.') && !key.includes(' ') },
    locale: 'en',
    pluginTitle: name => name.charAt(0).toUpperCase() + name.slice(1),
    onSelect: () => {},
    ...overrides
  }
}

const labels = (items: NavigationMenuItem[]) => items.map(item => item.children ? [item.label, item.children.map(child => child.label)] : item.label)

describe('the admin’s navigation', () => {
  it('builds the work sidebar: the dashboard, the inbox, the content, then each plugin’s pages', () => {
    expect(labels(buildAdminNav(input()).work)).toEqual([
      '«app.nav.dashboard»',
      '«app.nav.inbox»',
      '«nav.ai-changes»',
      '«app.nav.content»',
      // A plugin group with a collection group’s name joins it, after its collections.
      ['Website', ['Pages', 'Posts', 'Redirects']],
      '«nav.media»',
      '«nav.trash»',
      // A plugin without a group of its own: under its title; a group of one entry is that entry.
      '«greeter.inbox»'
    ])
  })

  it('counts what waits next to its entry', () => {
    const aiChanges = buildAdminNav(input()).work.find(item => item.to === '/ai-changes')
    expect(aiChanges?.badge).toBe('3')
  })

  it('leaves out what the team member may not do, a collection group with nothing to read and empty headings', () => {
    const work = buildAdminNav(input({ can: allBut('ai.review', 'collections.hidden.read', 'media.read') })).work
    expect(labels(work)).not.toContain('«app.nav.inbox»')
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

  it('builds the settings menu in its groups’ order, and leads Settings to its first page', () => {
    const nav = buildAdminNav(input())
    expect(nav.settingsGroups.map(group => group.group)).toEqual(['site', 'team', 'plugins', 'records'])
    expect(nav.settingsMenu[0]?.to).toBe('/')
    expect(nav.settingsMenu.filter(item => item.type === 'label').map(item => item.label)).toEqual(['«app.nav.groups.site»', '«app.nav.groups.team»', '«app.nav.groups.plugins»', '«app.nav.groups.records»'])
    expect(nav.settingsHome).toBe('/settings')
    expect(buildAdminNav(input({ can: () => false })).settingsHome).toBeUndefined()
  })

  it('searches every screen of both places, the screens reached another way and the site’s settings cards', () => {
    const search = buildAdminNav(input()).search
    const work = search.find(group => group.id === 'work')!.items!.map(item => item.to)
    expect(work).toEqual(expect.arrayContaining(['/', '/ai-changes', '/collections/pages', '/plugins/site-tools/redirects', '/changes']))
    const site = search.find(group => group.id === 'settings-site')!.items!.map(item => item.to)
    expect(site).toEqual(expect.arrayContaining(['/settings', '/settings#retention', '/settings#security-alerts']))
    const reader = buildAdminNav(input({ can: allBut('settings.read') })).search
    expect(reader.some(group => group.id === 'settings-site')).toBe(false)
  })

  it('closes the phone’s menu when a link is chosen', () => {
    let closed = 0
    const nav = buildAdminNav(input({
      onSelect: () => {
        closed++
      }
    }))
    for (const item of [nav.work[0]!, nav.settingsMenu[0]!, nav.settingsGroups[0]!.links[0]!]) (item.onSelect as () => void)()
    expect(closed).toBe(3)
  })
})

describe('the settings area', () => {
  const groups = buildAdminNav(input()).settingsGroups

  it('holds its entries’ screens and those under them, and plugins’ settings and pages', () => {
    expect(inSettingsArea('/team', groups)).toBe(true)
    expect(inSettingsArea('/audit/42', groups)).toBe(true)
    expect(inSettingsArea('/plugin-settings/mailer', groups)).toBe(true)
    expect(inSettingsArea('/plugin-pages/boxed/setup', groups)).toBe(true)
  })

  it('leaves plugins’ own work pages under /plugins in work', () => {
    expect(inSettingsArea('/plugins', groups)).toBe(true)
    expect(inSettingsArea('/plugins/greeter/inbox', groups)).toBe(false)
    expect(inSettingsArea('/collections/pages', groups)).toBe(false)
  })
})
