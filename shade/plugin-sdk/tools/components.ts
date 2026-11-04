import { emptyStyleSheet, validateStyles, type LocalStyle, type StyleSheet } from '@shadestack/styles'
import { describeComponent, validateComponent, WIDGETS, type ComponentDefinition, type ComponentInterface, type ComponentRules, type TypeEnvironment, type WidgetName } from '@shadestack/tree'

/** A component as a plugin writes one in code (a starter it gives the website editor): its definition and its elements' own styles. */
export interface ComponentInCode {
  name: string
  /** Its definition; properties, slots and variants may carry labels and more, which this check leaves be. */
  component: Omit<ComponentDefinition, 'defaults' | 'variants' | 'slots'> & Partial<Pick<ComponentDefinition, 'defaults' | 'variants' | 'slots'>>
  /** Its elements' own styles, by node id. */
  local?: Readonly<Record<string, unknown>>
}

export interface CheckComponentOptions {
  /** The site's languages its texts must fit; default English with Dutch, the languages a starter is written in. */
  languages?: { default: string, others?: readonly string[] }
  /** Other components it uses (the starters it requires), checked with it. */
  uses?: readonly ComponentInCode[]
  /** The types its bindings read besides its own properties (the site, the page, data sources' items). */
  types?: TypeEnvironment
  /** The plugins' visitor routes its islands call, and what they answer. */
  visitorRoutes?: ComponentRules['visitorRoutes']
  /** The site's styles its own styles are checked in (the variables they read); default an empty sheet. */
  styles?: StyleSheet
}

/** A component's interface as a library describes it: its properties and slots, and its shape from its tree. */
function interfaceOf(component: ComponentInCode['component'], lookup: (name: string) => ComponentInterface | undefined): ComponentInterface | undefined {
  const tree = component.tree as { nodes?: unknown } | null
  if (!tree || !Array.isArray(tree.nodes)) return undefined
  const shape = describeComponent(tree as never, { components: lookup })
  // Where each slot stands, from its tree; which components it takes, as declared.
  const slots = Object.fromEntries(Object.entries(shape.slots).map(([name, slot]) => {
    const allow = component.slots?.[name]?.allow
    return [name, { ...slot, ...(allow ? { allow } : {}) }]
  }))
  return { ...shape, props: component.props, slots }
}

/**
 * What is wrong with a component written in code, as the editor would refuse it (review rendering 3), for a plugin's
 * tests: `expect(checkComponent(starter)).toEqual([])`. Its definition (`validateComponent`: properties, defaults,
 * variants, its tree as a component's, its slots) with the components it uses, and its elements' own styles
 * (`validateStyles`), each problem as `path: message`. What only an instance knows (data sources that exist, forms) is
 * left to the editor when the component is added.
 */
export function checkComponent(component: ComponentInCode, options: CheckComponentOptions = {}): string[] {
  const library = new Map<string, ComponentInterface>()
  const lookup = (name: string): ComponentInterface | undefined => name.startsWith('shade:') ? WIDGETS[name as WidgetName] : library.get(name)
  for (const used of options.uses ?? []) {
    const described = interfaceOf(used.component, lookup)
    if (described) library.set(used.name, described)
  }
  const result = validateComponent({ defaults: {}, variants: {}, slots: {}, ...component.component }, {
    name: component.name,
    languages: options.languages ?? { default: 'en', others: ['nl'] },
    components: lookup,
    ...(options.types ? { types: options.types } : {}),
    ...(options.visitorRoutes ? { visitorRoutes: options.visitorRoutes } : {})
  })
  const problems = result.ok ? [] : result.issues.map(issue => `${issue.path}: ${issue.message}`)
  if (component.local && Object.keys(component.local).length) {
    const styles = validateStyles({ ...(options.styles ?? emptyStyleSheet()), local: { [`component-${component.name}`]: component.local as Record<string, LocalStyle> } })
    if (!styles.ok) problems.push(...styles.issues.map(issue => `${issue.path}: ${issue.message}`))
  }
  return problems
}
