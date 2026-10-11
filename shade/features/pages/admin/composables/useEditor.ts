import type { BlockPosition } from '../../../../blocks'
import type { BlockTree } from '../../../../blocks/types'
import type { PageWithDraft } from '../../shared/pages'
import type { InjectionKey, Ref } from 'vue'

export type AutosaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'conflict' | 'error'

export interface EditorState {
  page: PageWithDraft | null
  /** Working copy of the content. Replaced (never mutated) on every change. */
  tree: BlockTree
  selectedId: string | null
  hoveredId: string | null
  /** Previous trees, most recent last. Capped at HISTORY_LIMIT. */
  undoStack: BlockTree[]
  redoStack: BlockTree[]
  /** Tree differs from the last saved version. */
  dirty: boolean
  autosave: AutosaveStatus
  /** Version the working copy is based on; sent as `baseVersionId` when saving. */
  baseVersionId: string | null
  lastSavedAt: Date | null
}

export interface Editor {
  state: Ref<EditorState>
  canUndo: Readonly<Ref<boolean>>
  canRedo: Readonly<Ref<boolean>>

  /** Loads a page into the editor (from GET /api/pages/:id): tree = draft content, clears history. */
  load(page: PageWithDraft): void

  /**
   * Inserts a new block of `type` (`createBlockNode`) at `position` (`insertBlock`), selects it.
   * Pushes history. Surfaces TreeOperationError as a toast instead of throwing.
   */
  insert(type: string, position: BlockPosition): void
  /** `moveBlock`; skip history when the tree reference is unchanged (no-op move). */
  move(id: string, position: BlockPosition): void
  /** `duplicateBlock`, then select the copy. */
  duplicate(id: string): void
  /** `removeBlock`; clear the selection if it was inside the removed subtree. */
  remove(id: string): void
  /**
   * `updateBlock` with new props. Typing into a field fires this per keystroke: coalesce consecutive
   * updates of the same block within ~1 s into one history entry.
   */
  updateProps(id: string, props: Record<string, unknown>): void
  /**
   * Sets a block's variant. For blocks with `nesting.childrenPerVariant` (columns), add empty `column`
   * children or remove trailing ones (only if empty — otherwise ask for confirmation first) in the same
   * history step.
   */
  setVariant(id: string, variant: string): void

  /** Restores the previous tree; the current one goes to the redo stack. Selection is kept if the block still exists. */
  undo(): void
  redo(): void

  select(id: string | null): void
  hover(id: string | null): void

  /**
   * Saves the draft (PUT /api/pages/:id/draft with `baseVersionId`). On success update `baseVersionId`,
   * `dirty = false`, `autosave = 'saved'`. On 409 set `autosave = 'conflict'` and stop autosaving until
   * the user reloads or overwrites. On 422 keep dirty and expose the issues (BlockForm shows them).
   */
  save(): Promise<void>
}

export const HISTORY_LIMIT = 100
/** Autosave fires this long after the last change. */
export const AUTOSAVE_DELAY_MS = 2000

const EditorKey: InjectionKey<Editor> = Symbol('shade-editor')

/**
 * Creates the editor for one page and provides it to descendant components (`useEditor()`).
 * Call once in the editor page's setup.
 *
 * Every mutation follows the same steps (implement once in a private `commit(nextTree)` helper):
 * push the current tree on `undoStack` (drop the oldest beyond HISTORY_LIMIT), clear `redoStack`,
 * set `tree`, `dirty = true`, `autosave = 'pending'`, schedule autosave (debounced AUTOSAVE_DELAY_MS),
 * and notify the preview with an `update` bridge message.
 */
export function provideEditor(): Editor {
  const state = ref<EditorState>({
    page: null,
    tree: [],
    selectedId: null,
    hoveredId: null,
    undoStack: [],
    redoStack: [],
    dirty: false,
    autosave: 'idle',
    baseVersionId: null,
    lastSavedAt: null
  })

  const notImplemented = (): never => {
    // TODO(05-visual-editor): implement each mutation as documented on `Editor`.
    throw new Error('Not implemented')
  }

  const editor: Editor = {
    state,
    canUndo: computed(() => state.value.undoStack.length > 0),
    canRedo: computed(() => state.value.redoStack.length > 0),
    load: notImplemented,
    insert: notImplemented,
    move: notImplemented,
    duplicate: notImplemented,
    remove: notImplemented,
    updateProps: notImplemented,
    setVariant: notImplemented,
    undo: notImplemented,
    redo: notImplemented,
    select: (id) => {
      state.value.selectedId = id
    },
    hover: (id) => {
      state.value.hoveredId = id
    },
    save: async () => notImplemented()
  }

  // TODO(05-visual-editor): keyboard shortcuts (defineShortcuts): meta_z undo, meta_shift_z redo,
  // meta_s save, meta_d duplicate, delete/backspace remove (not while typing in an input).
  // TODO(05-visual-editor): flush a pending autosave on route leave / beforeunload.

  provide(EditorKey, editor)
  return editor
}

/** The editor provided by the closest `provideEditor()`. Throws outside the editor page. */
export function useEditor(): Editor {
  const editor = inject(EditorKey)
  if (!editor) throw new Error('useEditor() must be used inside the page editor (provideEditor)')
  return editor
}
