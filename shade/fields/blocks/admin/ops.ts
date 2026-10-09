import type { ComputedRef, InjectionKey, Ref } from 'vue'
import type { SerializedBlockDefinition } from '../../../blocks'

/** What FieldBlocks gives its rows (FieldBlocksItem): the tree operations on its value and shared state. */
export interface FieldBlocksOps {
  definitions: Readonly<Ref<Map<string, SerializedBlockDefinition>>>
  /** Ids of blocks whose form is open. */
  open: Ref<Set<string>>
  /** Another language is being edited: the structure is fixed. */
  fixed: ComputedRef<boolean>
  /** Path of the field from the form root (`content`), for issue and translation paths. */
  path: ComputedRef<string>
  update: (id: string, patch: { props?: Record<string, unknown>, variant?: string }) => boolean
  remove: (id: string) => boolean
  duplicate: (id: string) => boolean
  moveBy: (id: string, delta: -1 | 1) => boolean
  /** Opens the block picker for a new block inside `parentId` (null: the top level). */
  add: (parentId: string | null, parentType: string | null, index: number, ancestors: string[]) => void
}

export const FIELD_BLOCKS_OPS: InjectionKey<FieldBlocksOps> = Symbol('shade:field-blocks')
