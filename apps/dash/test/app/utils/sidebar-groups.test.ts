import { describe, expect, it } from 'vitest'
import { arrangeSidebarGroups, currentChain, railAlign } from '../../../app/utils/sidebar-groups.ts'

const link = (label: string) => ({ label, to: `/${label.toLowerCase()}` })

describe('the sidebar’s groups (dashboard polish, 2026-11-14)', () => {
  it('puts a plugin’s pages in the collection group of the same name, after its collections', () => {
    const { content, plugins } = arrangeSidebarGroups(
      [{ label: 'Shop', children: [link('Categories'), link('Products')] }, { label: 'Website', children: [link('Pages'), link('Posts')] }],
      [{ label: 'Shop', children: [link('Orders')] }, { label: 'Site', children: [link('Theme'), link('Redirects')] }]
    )
    expect(content.map(group => [group.label, group.children?.map(child => child.label)])).toEqual([['Shop', ['Categories', 'Products', 'Orders']], ['Website', ['Pages', 'Posts']]])
    expect(plugins.map(group => group.label)).toEqual(['Site'])
  })

  it('shows a collection group of one entry as that entry, which closes the menu, and keeps a plugin’s group a group', () => {
    const close = () => {}
    const { content, plugins } = arrangeSidebarGroups([{ label: 'Content', children: [link('Forms')] }], [{ label: 'Visits', children: [link('Visits')] }], close)
    expect(content).toEqual([{ ...link('Forms'), onSelect: close }])
    expect(plugins).toEqual([{ label: 'Visits', children: [link('Visits')] }])
  })

  it('names the groups holding a screen, outermost first, and none for a screen at the top level', () => {
    const items = [
      { label: 'Content', value: 'section:content', children: [link('Media'), { label: 'Shop', value: 'collections:Shop', children: [link('Products')] }] },
      { label: 'Customers', value: 'section:customers', children: [link('Contacts')] },
      link('Home')
    ]
    expect(currentChain(items, '/products/3')).toEqual(['section:content', 'collections:Shop'])
    expect(currentChain(items, '/media')).toEqual(['section:content'])
    expect(currentChain(items, '/contacts')).toEqual(['section:customers'])
    expect(currentChain(items, '/home')).toEqual([])
    // A heading over links (a module's group in More) is no level of its own.
    const more = [{ label: 'More', value: 'section:more', children: [{ label: 'Visits', children: [link('Reports')] }] }]
    expect(currentChain(more, '/reports')).toEqual(['section:more'])
    // A longer address is not under it: /media-extra is not /media.
    expect(currentChain(items, '/media-extra')).toEqual([])
  })

  it('opens a rail popover from the icon’s top, upwards from its bottom, or shifted into view', () => {
    const edge = { top: 0, bottom: 600 }
    // Fits below the icon's top.
    expect(railAlign({ top: 100, bottom: 140 }, 300, edge)).toBe('start')
    // Too tall from the top, but its top stays inside the sidebar when it ends at the icon's bottom.
    expect(railAlign({ top: 400, bottom: 440 }, 300, edge)).toBe('end')
    // Neither: the icon is near the top and the list is taller than what is below it.
    expect(railAlign({ top: 100, bottom: 140 }, 560, edge)).toBe('shift')
  })
})
