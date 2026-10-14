import type { FieldDescriptor } from '../features/entries/shared/fields'
import type { BlockNode } from './types'
import type * as z from 'zod'

export type BlockCategory = 'hero' | 'content' | 'marketing' | 'media' | 'layout' | 'form'

export interface BlockVariant<V extends string = string> {
  value: V
  label: string
  description?: string
}

/**
 * Where a block may appear and what it may contain. Omitted = a leaf block allowed at the top level.
 * Enforced by `validateBlockTree` (server) and the editor's block picker (client).
 */
export interface NestingRules {
  /** Block types allowed as children. `[]` (default) means the block takes no children. `'*'` means any. */
  accepts?: readonly string[] | '*'
  /**
   * Parent types this block may be placed in. Default: anywhere its parent accepts it.
   * `[]` means it can never be nested (top level only, e.g. section).
   */
  allowedParents?: readonly string[]
  /** May appear at the top level of a page. Default true. */
  allowTopLevel?: boolean
  /** Maximum number of direct children. */
  maxChildren?: number
  /** Minimum number of direct children (e.g. columns always has 2). */
  minChildren?: number
  /** This type may not appear anywhere inside another block of the same type (e.g. columns in columns). */
  noSelfNesting?: boolean
  /** Exact number of children per variant, e.g. columns `{ '2': 2, '3': 3, '4': 4 }`. */
  childrenPerVariant?: Readonly<Record<string, number>>
  /** Child types created with a new block (`createBlockNode`), e.g. `['column', 'column']`. */
  defaultChildren?: readonly string[]
}

type PropsSchema = z.ZodObject<z.ZodRawShape>

/** Everything SHADE knows about a block type. One definition per file in `definitions/`. */
export interface BlockDefinition<
  P extends PropsSchema = PropsSchema,
  V extends string = string
> {
  /** Unique type name stored in `BlockNode.type`, kebab-case. Module blocks use `<module>.<name>`. */
  type: string
  label: string
  /** Iconify name, e.g. `i-lucide-megaphone`. */
  icon: string
  category: BlockCategory
  description?: string
  /** Validates `BlockNode.props`. Use strict objects: unknown props are rejected. */
  props: P
  /** Editor form, in display order. `name` must be a key of the props schema. */
  fields: readonly FieldDescriptor<keyof z.input<P> & string>[]
  variants: readonly BlockVariant<V>[]
  defaultVariant: NoInfer<V>
  /** Props of a freshly inserted block. Must pass `props`. */
  defaultProps: z.input<P>
  nesting?: NestingRules
  /**
   * A data block (decision 0013): its children are an item template, repeated for every item of the data source
   * in `props.source` (settings in `props.parameters`). Props inside may be bound to item fields: `{ bind: 'title' }`.
   */
  itemTemplate?: boolean
  /**
   * A data block that shows the item fields editors choose (decision 0013, level 2 "what to show"): `props.source`,
   * `props.parameters` and `props.show` (`[{ id?, field, label }]`). No children. The labels are text: translated per
   * language like a repeater's items, by item id.
   */
  showsFields?: boolean
  /** The one data source this block shows (the product grid: `commerce.products`, decision 20): not chosen by editors. */
  dataSource?: string
  /**
   * Differs per visitor (decision 0014): on the site it renders as a server island, on the site's server for each
   * request, with the signed-in visitor in `context.visitor`. Static pages stay static around it.
   */
  personal?: boolean
  /**
   * A block built from existing blocks (an uploaded plugin's, decision 0040): the site renders these built-in blocks
   * instead, with this block's field values filled in (`expandTemplate`). It has no component of its own.
   */
  template?: readonly BlockNode[]
}

/**
 * A block's repeater props whose items carry text, beyond its `fields`: a block showing chosen fields has its
 * `show` list (labels), edited in the inspector's Data section.
 */
export function textLists(definition: Pick<BlockDefinition, 'showsFields'> | undefined): { name: string, members: string[] }[] {
  return definition?.showsFields ? [{ name: 'show', members: ['label'] }] : []
}

/** Blocks that show a data source's items: a List (item template) or a block showing chosen fields. */
export function isDataBlock(definition: Pick<BlockDefinition, 'itemTemplate' | 'showsFields'>): boolean {
  return Boolean(definition.itemTemplate || definition.showsFields)
}

/** Props type of a definition: `BlockProps<typeof hero>`. */
export type BlockProps<D extends BlockDefinition> = z.output<D['props']>

/** Identity helper that infers and checks prop names, variants and default props. */
export function defineBlock<P extends PropsSchema, const V extends string>(
  definition: BlockDefinition<P, V>
): BlockDefinition<P, V> {
  return definition
}

/** A definition without its Zod schema: what `GET /api/blocks` returns to the admin. */
export type SerializedBlockDefinition = Omit<BlockDefinition, 'props' | 'fields' | 'defaultProps'> & {
  fields: readonly FieldDescriptor[]
  defaultProps: Record<string, unknown>
}

/**
 * A block type for other frameworks (decision 0041): everything to render SHADE's block trees without SHADE's code,
 * with the props as JSON Schema (from the Zod definition, the shape a client receives).
 */
export type PublicBlockType = Omit<SerializedBlockDefinition, 'template'> & {
  propsSchema: Record<string, unknown>
  /** For a block built from existing blocks: the built-in blocks it renders as (`expandTemplate`). */
  template?: readonly BlockNode[]
}

export function serializeBlock(definition: BlockDefinition): SerializedBlockDefinition {
  const { props: _props, ...rest } = definition
  return {
    ...rest,
    fields: definition.fields as readonly FieldDescriptor[],
    defaultProps: definition.defaultProps as Record<string, unknown>
  }
}
