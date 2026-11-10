import { isRecord, type PlainValue } from '@shadestack/expressions'
import { ClassId, isBinding, propertyProblem, textIn, type ComponentInterface, type ComponentNode, type JsonValue, type TreeNode } from '@shadestack/tree'
import { RENDER_LIMITS } from './limits.ts'
import { boundProperty } from './properties.ts'
import { resolveWidget } from './resolve-widget.ts'
import type { LiveValue, ResolvedCode, ResolvedNode, TemplateNode } from './resolved.ts'
import { EMPTY_SET, readStored, type Ctx, type Frame, type Resolver } from './resolver.ts'
import { isWidgetName } from './widgets.ts'

/**
 * An instance's classes (its variant's, then its own) on the top elements of its component's own nodes (decision 0016
 * point 3): after each element's own classes; through If and Each; on a slot's fallback (the component's own content)
 * but never on what an instance puts in the slot (the outer tree's); on an island's top elements, not its wrapper; and
 * on an instance at the top as its own, so an inner instance's classes come before an outer one's.
 */
function withTopClasses(nodes: readonly TreeNode[], extra: readonly string[]): TreeNode[] {
  return nodes.map((node): TreeNode => {
    switch (node.type) {
      case 'element':
      case 'component': return { ...node, classes: [...new Set([...(node.classes ?? []), ...extra])] }
      case 'if': return { ...node, then: withTopClasses(node.then, extra), ...(node.else ? { else: withTopClasses(node.else, extra) } : {}) }
      case 'each': return { ...node, children: withTopClasses(node.children, extra), ...(node.empty ? { empty: withTopClasses(node.empty, extra) } : {}) }
      case 'slot': return node.fallback ? { ...node, fallback: withTopClasses(node.fallback, extra) } : node
      case 'island': return { ...node, children: withTopClasses(node.children, extra) }
      default: return node
    }
  })
}

/** The empty value of a property an instance and the component leave unset. */
function emptyValue(property: ComponentInterface['props'][string]): PlainValue {
  switch (property.type) {
    case 'text':
    case 'class': return ''
    case 'number': return 0
    case 'toggle': return false
    case 'choice': return property.choices?.[0] ?? ''
    default: return null
  }
}

/** An instance's properties: known now, or live; with the component's defaults for those it leaves unset. */
export function resolveProps(r: Resolver, node: ComponentNode, ui: ComponentInterface, defaults: Readonly<Record<string, JsonValue>>, ctx: Ctx): { values: Record<string, unknown>, live: Record<string, LiveValue>, unset: Set<string> } {
  const { input, report, resolveValue, passesOnUnset } = r
  const values: Record<string, unknown> = {}
  const live: Record<string, LiveValue> = {}
  const unset = new Set<string>()
  for (const name of Object.keys(node.props ?? {})) {
    if (!Object.hasOwn(ui.props, name)) report(ctx, node.id, { code: 'property', place: `props.${name}`, reason: `The component has no property ${name}` })
  }
  for (const [name, property] of Object.entries(ui.props)) {
    const written = node.props && Object.hasOwn(node.props, name) ? node.props[name]! : undefined
    // An unset property of the instance around, given on as it is: not given here either.
    const given = written && passesOnUnset(written, ctx) ? undefined : written
    const translatable = (property.type === 'text' || property.type === 'richtext') && property.translatable !== false
    const literal = (value: JsonValue, place: string): unknown => {
      const problem = propertyProblem(property, value)
      if (problem) {
        report(ctx, node.id, { code: 'property', place, reason: `${name} ${problem}` })
        return emptyValue(property)
      }
      if (!translatable || !isRecord(value)) return value
      return property.type === 'text'
        ? textIn(value as Record<string, string>, input.locale, input.defaultLocale)
        : (Object.hasOwn(value, input.locale) ? value[input.locale] : input.defaultLocale && Object.hasOwn(value, input.defaultLocale) ? value[input.defaultLocale] : null) ?? null
    }
    if (given && isBinding(given)) {
      const resolved = resolveValue(given, ctx, node.id, `props.${name}`)
      if (resolved.kind === 'live') {
        live[name] = resolved.value
        continue
      }
      if (resolved.kind === 'failed') {
        values[name] = emptyValue(property)
        continue
      }
      // What the binding gave, held to the property's type (properties.ts): an entry, a data source or a tree past
      // the save gate may give anything, and a widget builds its markup from its properties.
      const checked = boundProperty(property, resolved.value)
      if (!checked.ok) report(ctx, node.id, { code: 'property', place: `props.${name}`, reason: `${name} ${checked.problem}` })
      values[name] = checked.ok ? checked.value ?? emptyValue(property) : emptyValue(property)
      continue
    }
    if (given) {
      values[name] = literal(given.value, `props.${name}`)
      continue
    }
    if (Object.hasOwn(defaults, name)) values[name] = literal(defaults[name]!, `defaults.${name}`)
    else {
      values[name] = emptyValue(property)
      unset.add(name)
    }
  }
  return { values, live, unset }
}

/**
 * A code component (decision 0021): its properties now (a binding evaluated, never live), its slots' content
 * resolved here. Only outside islands and live parts, since the frontend renders it on the server.
 */
function resolveCode(r: Resolver, node: ComponentNode, ctx: Ctx): TemplateNode[] {
  const { report, resolveValue, spendValue, marks, resolveNodes } = r
  if (ctx.island || ctx.inLive) {
    report(ctx, node.id, { code: 'component', reason: `${node.component} is a code component: it renders on the server, never in an island or a part that changes in the browser` })
    return []
  }
  if (node.classes?.length) report(ctx, node.id, { code: 'property', place: 'classes', reason: `${node.component} is a code component, which takes no classes` })
  const props: Record<string, PlainValue> = {}
  for (const [name, value] of Object.entries(node.props ?? {})) {
    const resolved = resolveValue(value, ctx, node.id, `props.${name}`)
    if (resolved.kind !== 'static') continue
    spendValue(resolved.value)
    props[name] = resolved.value as PlainValue
  }
  const slots: Record<string, ResolvedNode[]> = {}
  // Outside islands nothing is live, so each slot's content is plain resolved nodes.
  for (const [name, content] of Object.entries(node.slots ?? {})) slots[name] = resolveNodes(content, ctx) as ResolvedNode[]
  const resolved: ResolvedCode = { kind: 'code', name: node.component, nodeId: node.id, ...(node.variant !== undefined ? { variant: node.variant } : {}), props, slots, attributes: marks(ctx, node.id) }
  return [resolved]
}

export function resolveComponent(r: Resolver, node: ComponentNode, ctx: Ctx): TemplateNode[] {
  const { input, components, report, resolveNodes } = r
  if (isWidgetName(node.component)) return resolveWidget(r, node, ctx)
  const library = input.components
  const component = library && Object.hasOwn(library, node.component) ? library[node.component]! : undefined
  const code = input.codeComponents?.includes(node.component) === true
  if (component && code) {
    report(ctx, node.id, { code: 'component', reason: `${node.component} is both a component of the library and a code component` })
    return []
  }
  if (code) return resolveCode(r, node, ctx)
  if (!component) {
    report(ctx, node.id, { code: 'component', reason: `There is no component ${node.component}` })
    return []
  }
  if (ctx.frame.chain.includes(node.component)) {
    report(ctx, node.id, { code: 'recursion', reason: `${node.component} places itself` })
    return []
  }
  if (ctx.frame.chain.length >= RENDER_LIMITS.instances) {
    report(ctx, node.id, { code: 'too-deep', reason: `Components nest at most ${RENDER_LIMITS.instances} deep` })
    return []
  }
  let stored = components.get(node.component)
  if (!stored) components.set(node.component, stored = readStored(component.tree))
  if (!stored.ok) {
    report(ctx, node.id, { code: 'component', reason: `The tree of ${node.component} can't be read: ${stored.reason}` })
    return []
  }
  const variants = component.variants ?? {}
  let variantName = node.variant ?? component.defaultVariant
  if (variantName !== undefined && (!Object.hasOwn(variants, variantName) || (component.interface.variants && !component.interface.variants.includes(variantName)))) {
    report(ctx, node.id, { code: 'property', place: 'variant', reason: `${node.component} has no variant ${variantName}` })
    variantName = undefined
  }
  const variant = variantName !== undefined ? variants[variantName]! : undefined
  const props = resolveProps(r, node, component.interface, { ...component.defaults, ...variant?.props }, ctx)
  const top = [...(variant?.classes ?? []), ...(node.classes ?? [])].filter(name => ClassId.safeParse(name).success)
  const liveProps = new Set(Object.keys(props.live))
  const needsScope = ctx.island !== null && (liveProps.size > 0 || ctx.live.size > 0 || ctx.liveProps.size > 0)
  const capture = needsScope ? ++r.state.captures : undefined
  const frame: Frame = {
    treeId: component.treeId ?? `component:${node.component}`,
    instance: [...ctx.frame.instance, node.id],
    chain: [...ctx.frame.chain, node.component],
    slots: { content: node.slots ?? {}, outer: ctx },
    top
  }
  const inner: Ctx = {
    frame,
    values: { ...(Object.hasOwn(ctx.values, 'entry') ? { entry: ctx.values.entry } : {}), ...(Object.hasOwn(ctx.values, 'site') ? { site: ctx.values.site } : {}), ...(Object.hasOwn(ctx.values, 'page') ? { page: ctx.values.page } : {}), props: props.values },
    live: EMPTY_SET,
    liveProps,
    unsetProps: props.unset,
    island: ctx.island,
    inLive: ctx.inLive,
    capture,
    path: [...ctx.path, node.id],
    place: ctx.place
  }
  // The instance's classes on its component's top elements, before resolving (decision 0016 point 3): its slots'
  // content is the outer tree's and goes without them.
  const resolved = resolveNodes(top.length ? withTopClasses(stored.nodes, top) : stored.nodes, inner)
  if (capture === undefined) return resolved
  return [{ kind: 'scope', capture, ...(liveProps.size ? { props: props.live } : {}), children: resolved }]
}
