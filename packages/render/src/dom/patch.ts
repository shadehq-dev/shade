import { isVoidTag, isWritableTag, writableAttributes } from '../names.ts'
import type { AttributeValues, ResolvedNode } from '../resolved.ts'

/*
 * Brings a part of the page in line with resolved nodes, changing only what the island's view changed: for renderers
 * without a framework's own rendering in the browser (Astro's client islands). Like React, Vue and Svelte, it leaves
 * alone what the view doesn't control:
 * - elements are kept where their tag (and their loop key) stay, so an input keeps its focus and what was typed;
 * - an attribute is set or removed only when the view's value for it changed since the last view, so what the browser
 *   or a widget changed in between stays (a `<details>` the visitor opened, the tab a `shade-tabs` selected, an open
 *   dialog, a menu shown);
 * - a form control's live value (`value`, `checked`, `selected`) is set only for the attributes the island's state
 *   sets (`bound`), so what a visitor typed in a field the state doesn't hold stays.
 * Text is set as text and attributes as attributes, never as HTML; an `on…` attribute is never set, and an element
 * whose tag can't be written is left out.
 */

const KEYS = new WeakMap<Node, string>()
/** The attributes each element was given by the last view that touched it. */
const VIEWS = new WeakMap<Element, AttributeValues>()

const writable = (node: ResolvedNode): boolean => node.kind === 'text' || (node.kind === 'element' && isWritableTag(node.tag))

const isSame = (dom: Node, node: ResolvedNode): boolean => {
  if (node.kind === 'text') return dom.nodeType === Node.TEXT_NODE
  if (node.kind !== 'element' || dom.nodeType !== Node.ELEMENT_NODE) return false
  if ((dom as Element).localName !== node.tag) return false
  const key = KEYS.get(dom)
  return key === undefined || key === node.key
}

function create(node: ResolvedNode, document: Document): Node {
  if (node.kind === 'text') return document.createTextNode(node.text)
  const element = document.createElement((node as ResolvedNode & { kind: 'element' }).tag)
  VIEWS.set(element, {})
  update(element, node as ResolvedNode & { kind: 'element' })
  return element
}

/** The properties that follow an attribute only until the visitor changes them: kept in line by hand. */
function syncProperty(element: Element, name: string, value: string | true | undefined): void {
  const control = element as Partial<HTMLInputElement & HTMLOptionElement>
  if (name === 'value' && 'value' in element && control.value !== (value === undefined || value === true ? '' : value)) control.value = value === undefined || value === true ? '' : value
  if (name === 'checked' && 'checked' in element) control.checked = value !== undefined
  if (name === 'selected' && 'selected' in element) control.selected = value !== undefined
}

/** What an element's attributes were before: the last view's, or (the first time) what the page holds. */
function previous(element: Element): AttributeValues {
  const known = VIEWS.get(element)
  if (known) return known
  const out: AttributeValues = {}
  for (const attribute of element.attributes) out[attribute.name] = attribute.value
  return out
}

function update(element: Element, node: ResolvedNode & { kind: 'element' }): void {
  if (node.key !== undefined) KEYS.set(element, node.key)
  const before = previous(element)
  const next = writableAttributes(node.attributes)
  for (const name of Object.keys(before)) {
    if (!Object.hasOwn(next, name)) element.removeAttribute(name)
  }
  for (const [name, value] of Object.entries(next)) {
    const text = value === true ? '' : value
    const was = Object.hasOwn(before, name) ? before[name] : undefined
    if (was === undefined || (was === true ? '' : was) !== text) element.setAttribute(name, text)
  }
  // The live values the island's state sets, every time (as React's controlled inputs): only those.
  for (const name of node.bound ?? []) syncProperty(element, name, Object.hasOwn(next, name) ? next[name] : undefined)
  VIEWS.set(element, next)
  if (!isVoidTag(node.tag)) patchChildren(element, node.children)
}

/** Makes `parent`'s children match `nodes`. */
export function patchChildren(parent: Element, all: readonly ResolvedNode[]): void {
  const nodes = all.filter(writable)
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
    if (match && (used.has(match) || !isSame(match, node))) match = undefined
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
