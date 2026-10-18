import { createElement, Fragment, type ReactNode } from 'react'
import type { AttributeValues, ResolvedElement, ResolvedNode } from '@shadecms/render'

/*
 * Resolved nodes (`@shadecms/render`, decision 0063) as React elements: shared by the server component (`ShadeTree`)
 * and the client islands. The core decided and checked everything; this only writes it React's way: attribute names
 * in React's spelling, form controls' first values as `defaultValue` and `defaultChecked` (and the island's live
 * ones controlled), and text as children, which React escapes. Never `dangerouslySetInnerHTML`.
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

/** Every option's value in a select (through optgroups) that is selected. */
function selectedValues(select: ResolvedElement): string[] {
  const out: string[] = []
  const visit = (nodes: readonly ResolvedNode[]) => {
    for (const node of nodes) {
      if (node.kind !== 'element') continue
      if (node.tag === 'option' && node.attributes.selected !== undefined) {
        const value = node.attributes.value
        out.push(typeof value === 'string' ? value : node.children.map(child => (child.kind === 'text' ? child.text : '')).join(''))
      }
      if (node.tag === 'optgroup') visit(node.children)
    }
  }
  visit(select.children)
  return out
}

/** An element's attributes as React props. */
export function reactProps(tag: string, attributes: AttributeValues, element?: ResolvedElement): Record<string, unknown> {
  const props: Record<string, unknown> = {}
  const controlled = new Set(element?.bound ?? [])
  for (const [name, value] of Object.entries(attributes)) {
    if (/^on/i.test(name)) continue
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
  if (element && tag === 'select') {
    const values = selectedValues(element)
    if (values.length) props.defaultValue = attributes.multiple !== undefined ? values : values[0]
  }
  return props
}

const VOID = new Set(['area', 'br', 'col', 'hr', 'img', 'input', 'source', 'track', 'wbr'])

/** The island component, given by the caller so this file stays importable on the server and in the browser. */
export type IslandComponent = (props: { node: ResolvedNode & { kind: 'client-island' } }) => ReactNode

/** One resolved node as a React node. */
export function renderNode(node: ResolvedNode, key: string | number, Island?: IslandComponent): ReactNode {
  switch (node.kind) {
    case 'text':
      return node.text
    case 'element': {
      const props = { ...reactProps(node.tag, node.attributes, node), key: node.key ?? key }
      if (VOID.has(node.tag)) return createElement(node.tag, props)
      if (node.tag === 'textarea') return createElement('textarea', { ...props, defaultValue: node.children.map(child => (child.kind === 'text' ? child.text : '')).join('') })
      return createElement(node.tag, props, ...node.children.map((child, index) => renderNode(child, index, Island)))
    }
    case 'server-island':
      return createElement('shade-island', { ...reactProps('shade-island', node.attributes), key }, ...(node.children ?? []).map((child, index) => renderNode(child, index, Island)))
    case 'client-island':
      return Island ? createElement(Island, { node, key }) : null
  }
}

/** Resolved nodes as a fragment. */
export const renderNodes = (nodes: readonly ResolvedNode[], Island?: IslandComponent): ReactNode =>
  createElement(Fragment, null, ...nodes.map((node, index) => renderNode(node, index, Island)))
