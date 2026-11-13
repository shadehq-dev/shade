import type { ComponentName, Name } from './names.ts'
import type { ComponentProperty } from './components.ts'
import { createExpressionChecker, propertyTypes, type TypeEnvironment } from './expression.ts'
import { childLists, type NodeTree, type TreeNode } from './nodes.ts'
import { ClassId } from './names.ts'
import { propertyProblem, validateTree, type ValidateTreeOptions } from './validate.ts'
import type { JsonValue } from './values.ts'

/*
 * A library component as data (review rendering 2), whoever keeps it: the website plugin's library, a starter a plugin
 * contributes, a test. What the renderer takes (`@shadestack/render`'s `LibraryComponent`) and the checker's interface
 * (`ComponentInterface`) are made from it. `validateComponent` checks one with what can be checked without a database:
 * the caller gives what it knows of the site (its languages, the library's other components, its forms and routes, the
 * types of its data) as rules.
 */

export interface ComponentDefinition {
  /** Its node tree, as stored (checked by `validateComponent` as a component's). */
  tree: unknown
  props: Readonly<Record<Name, ComponentProperty>>
  /** Its slots, by name: each placed once in the tree; `allow` the components an editor may put there. */
  slots: Readonly<Record<Name, { allow?: readonly ComponentName[] | undefined }>>
  /** Its variants: classes for its top elements, and the defaults they change. */
  variants: Readonly<Record<string, { classes?: readonly string[] | undefined, props?: Readonly<Record<string, JsonValue>> | undefined }>>
  defaultVariant?: string | undefined
  /** The value of each property an instance leaves unset. */
  defaults: Readonly<Record<string, JsonValue>>
}

export interface ComponentRules extends Omit<ValidateTreeOptions, 'kind' | 'expressions'> {
  /** The component's own name: an instance of itself, here or through another component, is refused. */
  name: string
  /** The types its bindings read besides its own properties (the site, the page, data sources' items). */
  types?: TypeEnvironment
}

export interface ComponentIssue {
  /** Where: `props.<name>`, `defaults.<name>`, `variants.<name>.classes`, `slots.<name>`, `tree.<path>`. */
  path: string
  message: string
  /** The message's translation key (decision 0004 point 19), for the admin; absent for a message with a value in it. */
  key?: string
}

export type ValidateComponentResult = { ok: true, tree: NodeTree } | { ok: false, issues: ComponentIssue[] }

/** The names of the components `nodes` hold instances of, however deep (not through the components themselves). */
export function instancesIn(nodes: readonly TreeNode[]): Set<string> {
  const names = new Set<string>()
  const stack = [...nodes]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'component') names.add(node.component)
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return names
}

/** The slots a component's tree places, by name. */
export function placedSlots(nodes: readonly TreeNode[]): Set<string> {
  const names = new Set<string>()
  const stack = [...nodes]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'slot') names.add(node.name)
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return names
}

/**
 * Checks `definition` as component `rules.name`: its properties (a choice has choices, only a data source property
 * names a source, which exists), defaults that fit their properties, its variants' classes and default variant, its
 * tree as a component's (`validateTree` with `kind: component`, its own properties in scope as `props`, a source
 * property's items as its source's, the library's other components but never itself), and every declared slot placed
 * once and none undeclared. Returns the tree as checked.
 */
export function validateComponent(definition: ComponentDefinition, rules: ComponentRules): ValidateComponentResult {
  const issues: ComponentIssue[] = []
  const { name, types = {}, ...treeRules } = rules
  const items: Record<string, NonNullable<ReturnType<NonNullable<TypeEnvironment['sources']>>>> = {}
  for (const [prop, property] of Object.entries(definition.props)) {
    if (property.type === 'choice' && !property.choices?.length) issues.push({ path: `props.${prop}.choices`, message: 'A choice needs its choices', key: 'tree.errors.choiceNeedsChoices' })
    if (property.source !== undefined && property.type !== 'source') issues.push({ path: `props.${prop}.source`, message: 'Only a data source property names a source', key: 'tree.errors.sourceOnlyOnSource' })
    if (property.type === 'source' && property.source) {
      const item = types.sources?.({ source: property.source })
      if (item) items[prop] = item
      else issues.push({ path: `props.${prop}.source`, message: `The data source "${property.source}" does not exist` })
    }
  }
  for (const [prop, value] of Object.entries(definition.defaults)) {
    const property = Object.hasOwn(definition.props, prop) ? definition.props[prop] : undefined
    if (!property) issues.push({ path: `defaults.${prop}`, message: `The component has no property ${prop}` })
    else {
      const problem = propertyProblem(property, value)
      if (problem) issues.push({ path: `defaults.${prop}`, message: `${prop}: ${problem}` })
    }
  }
  for (const [variant, { classes = [] }] of Object.entries(definition.variants)) {
    for (const [at, id] of classes.entries()) {
      if (!ClassId.safeParse(id).success) issues.push({ path: `variants.${variant}.classes.${at}`, message: 'A class id: letters, digits, - and _', key: 'tree.errors.classId' })
    }
  }
  if (definition.defaultVariant !== undefined && !Object.hasOwn(definition.variants, definition.defaultVariant)) {
    issues.push({ path: 'defaultVariant', message: `The component has no variant ${definition.defaultVariant}` })
  }
  const checked = validateTree(definition.tree, {
    ...treeRules,
    kind: 'component',
    // An instance of itself is a loop: refused (through another component too, below).
    components: other => (other === name ? undefined : treeRules.components?.(other)),
    expressions: createExpressionChecker({ ...types, props: propertyTypes(definition.props, items) })
  })
  if (!checked.ok) issues.push(...checked.issues.map(issue => ({ path: issue.path ? `tree.${issue.path}` : 'tree', message: issue.message, ...(issue.key ? { key: issue.key } : {}) })))
  else {
    const placed = placedSlots(checked.tree.nodes)
    for (const slot of Object.keys(definition.slots)) if (!placed.has(slot)) issues.push({ path: `slots.${slot}`, message: `The slot ${slot} is not placed in the component` })
    for (const slot of placed) if (!Object.hasOwn(definition.slots, slot)) issues.push({ path: 'tree', message: `The tree places a slot ${slot} the component doesn't declare` })
    // Itself, or a component that holds it (the library's `uses`, through the components it uses in turn).
    const instances = [...instancesIn(checked.tree.nodes)]
    if (instances.some(other => other === name || treeRules.components?.(other)?.uses?.includes(name))) {
      issues.push({ path: 'tree', message: 'A component can\'t hold itself', key: 'tree.errors.componentHoldsItself' })
    }
  }
  return issues.length || !checked.ok ? { ok: false, issues } : { ok: true, tree: checked.tree }
}
