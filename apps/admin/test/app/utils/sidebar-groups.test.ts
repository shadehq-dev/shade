import { describe, expect, it } from 'vitest'
import { arrangeSidebarGroups } from '../../../app/utils/sidebar-groups.ts'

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

  it('shows a group of one entry as that entry, which closes the menu', () => {
    const close = () => {}
    const { content, plugins } = arrangeSidebarGroups([{ label: 'Content', children: [link('Forms')] }], [{ label: 'Visits', children: [link('Visits')] }], close)
    expect(content).toEqual([{ ...link('Forms'), onSelect: close }])
    expect(plugins).toEqual([{ ...link('Visits'), onSelect: close }])
  })
})
