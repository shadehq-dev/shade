import { FORBIDDEN_NAMES } from '@shadestack/expressions'
import * as z from 'zod'

/*
 * The names a tree uses: node ids, the names editors give to loop items, slots, properties and state, and the
 * references to things kept outside the tree (components, style classes). Each is a narrow pattern, so a name can be
 * used as an object key, a CSS class part or a template variable without escaping.
 */

/**
 * The members every object has from `Object.prototype` (`constructor`, `toString`, `hasOwnProperty`, `valueOf`,
 * `__proto__`…), and `prototype`. A name in the tree often becomes a key in a record (a component's props, a library
 * keyed by component name, styles keyed by class id); as one of these it would read the prototype's member where
 * there should be nothing. Every name and reference below refuses them, and code reading a record by a name from the
 * tree uses `Object.hasOwn` all the same.
 */
export const OBJECT_MEMBERS: ReadonlySet<string> = FORBIDDEN_NAMES

/** Whether `name` is one of `OBJECT_MEMBERS`. */
export const isObjectMember = (name: string): boolean => OBJECT_MEMBERS.has(name)

const notObjectMember = (name: string) => !isObjectMember(name)
const RESERVED = 'This name is reserved (constructor, prototype, toString and the like)'

/** A node's id: unique within one tree, 1–64 url-safe characters. New ones come from `createNodeId`. */
export const NodeId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).refine(notObjectMember, RESERVED)
export type NodeId = string

/**
 * A name an editor chooses for something expressions read: an Each's item and index, a slot, a component property,
 * an island's state. camelCase, starting with a lowercase letter: `product`, `heroImage`.
 */
export const Name = z.string().min(1).max(64).regex(/^[a-z][A-Za-z0-9]*$/, 'A name such as product or heroImage').refine(notObjectMember, RESERVED)
export type Name = string

/**
 * A component, as a component instance names it: a library component (`card`, `pricing-table`) or a plugin's or code
 * component (`appointments.booking`), or one of SHADE's accessible widgets (`shade:dialog`, decision 0017), whose
 * colon keeps them apart from every library, plugin and code component. The website plugin's library and the
 * frontends' code components resolve it (editor plan C5); the tree only stores the name.
 */
export const ComponentName = z.string().min(1).max(64).regex(/^([a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)?|shade:[a-z][a-z0-9-]*)$/)
  .refine(name => name.replace(/^shade:/, '').split('.').every(notObjectMember), RESERVED)
export type ComponentName = string

/** A style class's id. The classes themselves (selectors, states, breakpoints) are B3's and live outside the tree. */
export const ClassId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).refine(notObjectMember, RESERVED)
export type ClassId = string

/** A language code, as SHADE's settings write it (decision 0005): `nl`, `en`, `nl-BE`. */
export const LanguageCode = z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'A language code such as nl, en or nl-BE')
export type LanguageCode = string

/** Random node id: 12 url-safe characters (~71 bits), as the old block tree's ids. */
export function createNodeId(): NodeId {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  let id = ''
  for (const byte of bytes) id += alphabet[byte & 63]
  return id
}
