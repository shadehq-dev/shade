import { isVoid } from '@shadecms/tree'
import type { ResolvedNode } from '../resolved'

/*
 * Brings a part of the page in line with resolved nodes, changing only what differs: for renderers without a
 * framework's own rendering in the browser (Astro's client islands). Elements are kept where their tag (and their
 * loop key) stay, so an input keeps its focus and what was typed while the island's state changes around it. Text is
 * set as text and attributes as attributes, never as HTML; an `on…` attribute is never set.
 */

const KEYS = new WeakMap<Node, string>()

const isSame = (dom: Node, node: ResolvedNode): boolean => {
  if (node.kind === 'text') return dom.nodeType === Node.TEXT_NODE
  if (node.kind !== 'element' || dom.nodeType !== Node.ELEMENT_NODE) return false
  if ((dom as Element).localName !== node.tag) return false
  const key = KEYS.get(dom)
  return key === undefined || key === node.key
}

function create(node: ResolvedNode, document: Document): Node {
  if (node.kind === 'text') return document.createTextNode(node.text)
  if (node.kind !== 'element') return document.createComment('')
  const element = document.createElement(node.tag)
  update(element, node)
  return element
}

/** The properties that follow an attribute only until the visitor changes them: kept in line by hand. */
function syncProperty(element: Element, name: string, value: string | true | undefined): void {
  const control = element as Partial<HTMLInputElement & HTMLOptionElement>
  if (name === 'value' && 'value' in element && control.value !== (value === undefined || value === true ? '' : value)) control.value = value === undefined || value === true ? '' : value
  if (name === 'checked' && 'checked' in element) control.checked = value !== undefined
  if (name === 'selected' && 'selected' in element) control.selected = value !== undefined
}

function update(element: Element, node: ResolvedNode & { kind: 'element' }): void {
  if (node.key !== undefined) KEYS.set(element, node.key)
  for (const attribute of [...element.attributes]) {
    if (!Object.hasOwn(node.attributes, attribute.name)) {
      element.removeAttribute(attribute.name)
      syncProperty(element, attribute.name, undefined)
    }
  }
  for (const [name, value] of Object.entries(node.attributes)) {
    if (/^on/i.test(name)) continue
    const text = value === true ? '' : value
    if (element.getAttribute(name) !== text) element.setAttribute(name, text)
    syncProperty(element, name, value)
  }
  if (!isVoid(node.tag)) patchChildren(element, node.children)
}

/** Makes `parent`'s children match `nodes`. */
export function patchChildren(parent: Element, nodes: readonly ResolvedNode[]): void {
  const document = parent.ownerDocument
  for (const child of [...parent.childNodes]) if (child.nodeType === Node.COMMENT_NODE) parent.removeChild(child)
  const existing = [...parent.childNodes]
  const keyed = new Map<string, Node>()
  for (const child of existing) {
    const key = KEYS.get(child)
    if (key !== undefined) keyed.set(key, child)
  }
  const used = new Set<Node>()
  let position = 0
  let index = 0
  nodes.forEach((node) => {
    let match: Node | undefined
    if (node.kind === 'element' && node.key !== undefined && keyed.has(node.key)) match = keyed.get(node.key)
    if (!match) {
      while (position < existing.length && used.has(existing[position]!)) position++
      const candidate = existing[position]
      if (candidate && isSame(candidate, node)) match = candidate
    }
    if (match && !isSame(match, node)) match = undefined
    let dom: Node
    if (match) {
      used.add(match)
      if (node.kind === 'text') {
        if (match.nodeValue !== node.text) match.nodeValue = node.text
      } else if (node.kind === 'element') {
        update(match as Element, node)
      }
      dom = match
    } else {
      dom = create(node, document)
    }
    // Moved only when it isn't in its place already: moving an element takes its focus away.
    const current = parent.childNodes[index] ?? null
    if (current !== dom) parent.insertBefore(dom, current)
    index++
  })
  for (const child of existing) if (!used.has(child)) child.parentNode?.removeChild(child)
}
