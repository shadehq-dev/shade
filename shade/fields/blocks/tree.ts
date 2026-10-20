import * as z from 'zod'

/** Block instance id. Unique within one tree; generated client- or server-side (`createBlockNode`). */
export const BlockId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
export type BlockId = z.infer<typeof BlockId>

/** Registered block type name, e.g. `hero`, `rich-text`, `appointments.booking`. */
export const BlockType = z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)?$/)

/**
 * One block in a page. Structural shape only: `props` is validated against the block's own
 * schema by `validateBlockTree` in @shadestack/blocks, which also enforces nesting rules.
 */
export interface BlockNode {
  id: string
  type: string
  variant?: string | undefined
  props: Record<string, unknown>
  children?: BlockNode[] | undefined
}

export const BlockNode: z.ZodType<BlockNode> = z.object({
  id: BlockId,
  type: BlockType,
  variant: z.string().max(64).optional(),
  props: z.record(z.string(), z.unknown()),
  get children() {
    return z.array(BlockNode).max(200).optional()
  }
})

/** A page's content: top-level blocks in order. */
export const BlockTree = z.array(BlockNode).max(500)
export type BlockTree = BlockNode[]

/**
 * A prop value that shows a field of the current item, inside a data block's item template (decision 0005):
 * `{ bind: 'title' }`. Only whole props are bound; the field must be in the data source's item shape.
 */
export const Binding = z.strictObject({ bind: z.string().min(1).max(60).regex(/^[A-Za-z_][\w]*$/) })
export type Binding = z.infer<typeof Binding>

export const isBinding = (value: unknown): value is Binding => Binding.safeParse(value).success

/** Item field kinds a text prop can show: anything that reads as text. */
const AS_TEXT = new Set(['text', 'textarea', 'email', 'url', 'slug', 'number', 'date', 'select'])

/**
 * Whether a block field (`target`, its kind) can show an item field of kind `source` (decision 0005): text props
 * take anything that reads as text, rich text also takes plain text, and every other kind only its own (an image an
 * image, a link a link). The bind menu offers only these, and saving refuses the rest.
 */
export function bindingFits(target: string, source: string): boolean {
  if (target === 'text' || target === 'textarea') return AS_TEXT.has(source)
  if (target === 'richtext') return source === 'richtext' || source === 'text' || source === 'textarea'
  return target === source
}
