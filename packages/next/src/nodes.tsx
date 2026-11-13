import { createElement, Fragment, type ComponentType, type ReactNode } from 'react'
import { isIconSvg, isVoidTag, isWritableTag, writableAttributes, type AttributeValues, type ResolvedCode, type ResolvedElement, type ResolvedNode } from '@shadestack/render/island'

/*
 * Resolved nodes (`@shadestack/render`, decision 0017) as React elements: shared by the server component (`ShadeTree`)
 * and the client islands. The core decided and checked everything; this only writes it React's way: attribute names
 * in React's spelling, form controls' first values as `defaultValue` and `defaultChecked` (and the island's live
 * ones controlled: an input's value or checked, a select's selected options), and text as children, which React
 * escapes. `dangerouslySetInnerHTML` only for an icon's SVG that passes `isIconSvg` (the icon set's own). An element
 * whose tag can't be written, an attribute whose name can't, or an icon that isn't the set's, is left out
 * (`isWritableTag`, `writableAttributes`, `isIconSvg`), as in every renderer.
 */

/** HTML attribute names React spells differently. */
const REACT_NAMES: Readonly<Record<string, string>> = {
  'class': 'className',
  'for': 'htmlFor',
  'tabindex': 'tabIndex',
  'readonly': 'readOnly',
  'colspan': 'colSpan',
  'rowspan': 'rowSpan',
  'maxlength': 'maxLength',
  'minlength': 'minLength',
  'autocomplete': 'autoComplete',
  'novalidate': 'noValidate',
  'playsinline': 'playsInline',
  'srclang': 'srcLang',
  'hreflang': 'hrefLang',
  'datetime': 'dateTime',
  'autoplay': 'autoPlay',
  'srcset': 'srcSet',
  'enterkeyhint': 'enterKeyHint',
  'inputmode': 'inputMode',
  'accept-charset': 'acceptCharset'
}

const noop = () => {}

/** A select's options (through optgroups). */
function optionsOf(select: ResolvedElement): ResolvedElement[] {
  const out: ResolvedElement[] = []
  const visit = (nodes: readonly ResolvedNode[]) => {
    for (const node of nodes) {
      if (node.kind !== 'element') continue
      if (node.tag === 'option') out.push(node)
      if (node.tag === 'optgroup') visit(node.children)
    }
  }
  visit(select.children)
  return out
}

/** An option's value: its `value`, or its text. */
const optionValue = (option: ResolvedElement): string => {
  const value = option.attributes.value
  return typeof value === 'string' ? value : option.children.map(child => (child.kind === 'text' ? child.text : '')).join('')
}

/** An element's attributes as React props. */
export function reactProps(tag: string, given: AttributeValues, element?: ResolvedElement): Record<string, unknown> {
  const attributes = writableAttributes(given)
  const props: Record<string, unknown> = {}
  const controlled = new Set(element?.bound ?? [])
  for (const [name, value] of Object.entries(attributes)) {
    if (tag === 'option' && name === 'selected') continue
    const live = controlled.has(name)
    if ((name === 'value' && (tag === 'input' || tag === 'textarea')) || (name === 'checked' && tag === 'input')) {
      const key = name === 'value' ? (live ? 'value' : 'defaultValue') : (live ? 'checked' : 'defaultChecked')
      props[key] = value
      if (live) props.onChange = noop
      continue
    }
    props[Object.hasOwn(REACT_NAMES, name) ? REACT_NAMES[name]! : name] = value
  }
  // A live value the state turned off is still controlled: off (React would otherwise leave the field as it is).
  if (controlled.has('checked') && tag === 'input' && !Object.hasOwn(attributes, 'checked')) {
    props.checked = false
    props.onChange = noop
  }
  if (controlled.has('value') && (tag === 'input' || tag === 'textarea') && !Object.hasOwn(attributes, 'value')) {
    props.value = ''
    props.onChange = noop
  }
  if (element && tag === 'select') {
    // React selects options through the select: `defaultValue` from the options written selected, or `value` (kept
    // in line with the island's state) when an option's `selected` is the state's.
    const options = optionsOf(element)
    const selected = options.filter(option => option.attributes.selected !== undefined).map(optionValue)
    const multiple = attributes.multiple !== undefined
    const choice = multiple ? selected : selected[0]
    if (options.some(option => option.bound?.includes('selected'))) {
      props.value = choice ?? (multiple ? [] : options[0] ? optionValue(options[0]) : '')
      props.onChange = noop
    } else if (selected.length) {
      props.defaultValue = choice
    }
  }
  return props
}

/**
 * A code component (decision 0021): the frontend's own React component, given its node (properties) and its slots'
 * content, already rendered.
 */
export type CodeComponent = ComponentType<{ node: ResolvedCode, slots: Record<string, ReactNode> }>

/** The frontend's code components, by name: the same names the page gives `resolvePage` as `codeComponents`. */
export type CodeComponents = Readonly<Record<string, CodeComponent>>

/** The island component, given by the caller so this file stays importable on the server and in the browser. */
export type IslandComponent = (props: { node: ResolvedNode & { kind: 'client-island' } }) => ReactNode

/** One resolved node as a React node. */
export function renderNode(node: ResolvedNode, key: string | number, Island?: IslandComponent, code?: CodeComponents): ReactNode {
  switch (node.kind) {
    case 'text':
      return node.text
    case 'element': {
      if (!isWritableTag(node.tag)) return null
      const props = { ...reactProps(node.tag, node.attributes, node), key: node.key ?? key }
      if (isVoidTag(node.tag)) return createElement(node.tag, props)
      if (node.tag === 'textarea') return createElement('textarea', { ...props, defaultValue: node.children.map(child => (child.kind === 'text' ? child.text : '')).join('') })
      return createElement(node.tag, props, ...node.children.map((child, index) => renderNode(child, index, Island, code)))
    }
    case 'server-island':
      return createElement('shade-island', { ...reactProps('shade-island', node.attributes), key }, ...(node.children ?? []).map((child, index) => renderNode(child, index, Island, code)))
    case 'client-island':
      // Keyed by the island: another island in the same place (the next page of a route) is a new component.
      return Island ? createElement(Island, { node, key: `island:${node.key}` }) : null
    case 'icon':
      // The icon set's own SVG (`@shadestack/render`'s icons.ts), written as it is once `isIconSvg` says it is one.
      if (!isIconSvg(node.svg)) return null
      return createElement('shade-icon', { ...reactProps('shade-icon', node.attributes), key, dangerouslySetInnerHTML: { __html: node.svg } })
    case 'code': {
      // One the frontend lacks renders nothing; in edit mode it stands in its wrapper with its markers.
      const Component = code && Object.hasOwn(code, node.name) ? code[node.name]! : undefined
      const slots = Object.fromEntries(Object.entries(node.slots).map(([name, nodes]) => [name, renderNodes(nodes, Island, code)]))
      const inner = Component ? createElement(Component, { node, slots }) : null
      return Object.keys(node.attributes).length
        ? createElement('shade-code', { ...reactProps('shade-code', node.attributes), key }, inner)
        : createElement(Fragment, { key }, inner)
    }
  }
}

/** Resolved nodes as a fragment. */
export const renderNodes = (nodes: readonly ResolvedNode[], Island?: IslandComponent, code?: CodeComponents): ReactNode =>
  createElement(Fragment, null, ...nodes.map((node, index) => renderNode(node, index, Island, code)))
