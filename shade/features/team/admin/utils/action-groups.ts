/** One action in a picker group. */
export interface PickerAction {
  action: string
  label: string
}

export interface PickerGroup {
  /** The area keys that stand in this group (a module and its collection with the same name share one). */
  areas: string[]
  label: string
  /** The heading it stands under: a collection's own group (Website, Content), so related collections sit together. */
  section: string
  actions: PickerAction[]
}

/** The action's source named for telling two apart: `collection`, `area` (one of SHADE's own) or `plugin`. */
export type AreaKind = 'collection' | 'area' | 'plugin'

export interface NamedAction {
  area: string
  areaLabel: string
  verbLabel: string
}

/**
 * Groups actions by the name of their area, so a module and its collection that share a name (Forms) are one group, and
 * orders them by section. Two actions of a group that would read the same ("View" of the collection and "View" of the
 * module) get their kind added, so a checkbox always says whose right it grants.
 */
export function groupActions(
  actions: readonly string[],
  nameOf: (action: string) => NamedAction,
  sectionOf: (area: string) => string,
  kindOf: (area: string) => AreaKind,
  kindWord: (kind: AreaKind) => string
): PickerGroup[] {
  const map = new Map<string, PickerGroup & { areaOf: Map<string, string> }>()
  for (const action of actions) {
    const name = nameOf(action)
    const key = name.areaLabel.trim().toLowerCase()
    if (!map.has(key)) map.set(key, { areas: [], label: name.areaLabel, section: sectionOf(name.area), actions: [], areaOf: new Map() })
    const group = map.get(key)!
    if (!group.areas.includes(name.area)) group.areas.push(name.area)
    group.actions.push({ action, label: name.verbLabel })
    group.areaOf.set(action, name.area)
  }
  for (const group of map.values()) {
    const taken = new Map<string, number>()
    for (const item of group.actions) taken.set(item.label, (taken.get(item.label) ?? 0) + 1)
    for (const item of group.actions) {
      if (taken.get(item.label)! > 1) item.label = `${item.label} (${kindWord(kindOf(group.areaOf.get(item.action)!))})`
    }
  }
  return [...map.values()]
    .map(({ areaOf: _areaOf, ...group }) => group)
    .sort((a, b) => Number(!!a.section) - Number(!!b.section) || a.section.localeCompare(b.section))
}
