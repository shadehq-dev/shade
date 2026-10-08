import * as z from 'zod'

/** Block instance id. Unique within one tree; generated client- or server-side (`createBlockNode`). */
export const BlockId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
export type BlockId = z.infer<typeof BlockId>

/** Registered block type name, e.g. `hero`, `rich-text`, `contact-form.form`. */
export const BlockType = z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)?$/)

/**
 * One block in a page. Structural shape only: `props` is validated against the block's own
 * schema by `validateBlockTree` in @shadecms/blocks, which also enforces nesting rules.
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
