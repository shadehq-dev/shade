import type { ComponentName, Name } from './names'

/*
 * What the tree needs to know of a component to check an instance of it: its properties, slots, variants and the tag
 * it renders as. The component itself (a stored node tree with typed properties in the website plugin's library, or a
 * code component registered in a frontend's repository) is editor plan C5's and platform step 6's; they implement
 * this interface for `validateTree` and the tree operations through a `ComponentLookup`.
 */

/**
 * A component property's type (editor plan, "Components"):
 * - `text`, `richtext`: translatable unless `translatable: false` (decision 0015);
 * - `number`, `toggle` (a boolean), `choice` (one of `choices`);
 * - `link` (a `LinkLiteral`), `image` (an `ImageLiteral`);
 * - `source`: a data source's name (decision 0013), `class`: a style class's id (B3). These two are literal only.
 */
export const PROPERTY_TYPES = ['text', 'richtext', 'number', 'toggle', 'choice', 'link', 'image', 'source', 'class'] as const
export type PropertyType = typeof PROPERTY_TYPES[number]

export interface ComponentProperty {
  type: PropertyType
  /** For `choice`: the values it may take. */
  choices?: readonly string[]
  /** For `text` and `richtext`: whether the text differs per language. Default true. */
  translatable?: boolean
  /** Whether an instance must set it. Default false: the component's default applies. */
  required?: boolean
}

export interface ComponentSlot {
  /** The components an editor may put in this slot (Puck's allow list). Absent: any component, element or text. */
  allow?: readonly ComponentName[]
  /** What the slot's content may be, as for an element: `flow` (default) or `phrasing` (a slot inside a button). */
  content?: 'flow' | 'phrasing'
}

export interface ComponentInterface {
  props: Readonly<Record<Name, ComponentProperty>>
  slots: Readonly<Record<Name, ComponentSlot>>
  /** Its variants' names; an instance names one or none (the component's default). */
  variants?: readonly string[]
  /**
   * The tag the component renders as, so the nesting rules see through it: a button component (`button`) is
   * interactive and phrasing, a card (`article`) is flow. Absent: a flow element that is not interactive.
   */
  root?: string
}

/** Finds a component by name, or undefined when there is none (an issue for `validateTree`). */
export type ComponentLookup = (name: ComponentName) => ComponentInterface | undefined
