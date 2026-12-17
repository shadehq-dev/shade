import { describe, expect, it } from 'vitest'
import { groupActions, type NamedAction } from '../../../../../../modules/team/team/admin/utils/action-groups.ts'

const names: Record<string, NamedAction> = {
  'media.read': { area: 'media', areaLabel: 'Media', verbLabel: 'View' },
  'media.upload': { area: 'media', areaLabel: 'Media', verbLabel: 'Upload' },
  'collections.posts.read': { area: 'collections.posts', areaLabel: 'Posts', verbLabel: 'View' },
  'collections.leads.read': { area: 'collections.leads', areaLabel: 'Leads', verbLabel: 'View' },
  'acme.leads.read': { area: 'acme', areaLabel: 'leads', verbLabel: 'View' },
  'acme.leads.send': { area: 'acme', areaLabel: 'leads', verbLabel: 'Send' }
}
const group = (actions: string[]) => groupActions(
  actions,
  action => names[action]!,
  area => (area.startsWith('collections.') ? 'Content' : ''),
  area => (area.startsWith('collections.') ? 'collection' : area === 'media' ? 'area' : 'plugin'),
  kind => kind
)

describe('groupActions', () => {
  it('groups by the name of the area, with the sections of collections after the others', () => {
    const groups = group(['collections.posts.read', 'media.read', 'media.upload'])
    expect(groups.map(item => item.label)).toEqual(['Media', 'Posts'])
    expect(groups[0]!.actions.map(item => item.label)).toEqual(['View', 'Upload'])
    expect(groups[1]!.section).toBe('Content')
  })

  it('merges a module and a collection that share a name, and tells their same-named actions apart', () => {
    const [merged, ...rest] = group(['collections.leads.read', 'acme.leads.read', 'acme.leads.send'])
    expect(rest).toEqual([])
    expect(merged!.areas).toEqual(['collections.leads', 'acme'])
    expect(merged!.actions).toEqual([
      { action: 'collections.leads.read', label: 'View (collection)' },
      { action: 'acme.leads.read', label: 'View (plugin)' },
      { action: 'acme.leads.send', label: 'Send' }
    ])
  })
})
