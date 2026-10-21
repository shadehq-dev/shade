import { blockView } from '@shadestack/core/blocks'

/**
 * A blocks field's blocks, from the node tree the admin API gives for it (decision 0014): its block view, typed as the
 * caller reads it.
 */
export const blocksOf = <T>(content: T): T => blockView(content) as unknown as T
