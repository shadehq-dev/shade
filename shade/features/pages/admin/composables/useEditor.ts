import { createBlockNode, duplicateBlock, findBlock, getBlock, insertBlock, moveBlock, removeBlock, TreeOperationError, updateBlock, type BlockPosition } from '../../../../blocks'
import type { BlockNode, BlockTree } from '../../../../blocks/types'
import type { ValidationIssue } from '../../../../platform/common'
import type { PageVersion, PageWithDraft } from '../../shared/pages'
import { commit, emptyHistory, redo as redoHistory, undo as undoHistory, type History } from '../utils/history'
import type { InjectionKey, Ref } from 'vue'

export type AutosaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'conflict' | 'error'

export interface EditorState {
  page: PageWithDraft | null
  /** Working copy of the content. Replaced (never mutated) on every change. */
  tree: BlockTree
  selectedId: string | null
  hoveredId: string | null
  /** Tree differs from the last saved version. */
  dirty: boolean
  autosave: AutosaveStatus
  /** Version the working copy is based on; sent as `baseVersionId` when saving. */
  baseVersionId: string | null
  lastSavedAt: Date | null
  /** Server validation issues of the last save (paths like `content.2.props.headline`). */
  issues: ValidationIssue[]
}

export interface Editor {
  state: Ref<EditorState>
  canUndo: Readonly<Ref<boolean>>
  canRedo: Readonly<Ref<boolean>>

  /** Loads a page into the editor (from GET /api/pages/:id): tree = draft content, clears history. */
  load(page: PageWithDraft): void
  /** Inserts a new block of `type` at `position`, selects it. */
  insert(type: string, position: BlockPosition): void
  /** Moves a block; a move to the same place adds no history. */
  move(id: string, position: BlockPosition): void
  /** Moves a block up (-1) or down (1) within its parent (outline menu, Alt+↑/↓). */
  moveBy(id: string, delta: -1 | 1): void
  /** Copies a block right after itself and selects the copy. */
  duplicate(id: string): void
  /** Removes a block; clears the selection if it was inside the removed subtree. */
  remove(id: string): void
  /** New props for a block; quick edits of the same block become one undo step. */
  updateProps(id: string, props: Record<string, unknown>): void
  /**
   * Sets a block's variant. For blocks with `nesting.childrenPerVariant` (columns), empty `column` children are
   * added or trailing ones removed in the same undo step; removing a child with content asks first.
   */
  setVariant(id: string, variant: string): Promise<void>

  undo(): void
  redo(): void
  select(id: string | null): void
  hover(id: string | null): void

  /**
   * Saves the draft (PUT /api/pages/:id/draft with `baseVersionId`). 409: `autosave = 'conflict'`, autosave
   * stops until the editor reloads or overwrites. 422: stays dirty, `issues` hold the problems.
   */
  save(options?: { overwrite?: boolean }): Promise<boolean>
  /** Called with every new tree, for the preview (`update` bridge message). */
  onChange(listener: (tree: BlockTree) => void): void
  /** Loads the page again from the server (after a conflict or a version restore), dropping unsaved changes. */
  reload(): Promise<void>
}

/** Autosave fires this long after the last change. */
export const AUTOSAVE_DELAY_MS = 2000

const EditorKey: InjectionKey<Editor> = Symbol('shade-editor')

/**
 * Creates the editor for one page and provides it to descendant components (`useEditor()`). Call once in the
 * editor page's setup. Every change goes through `apply`: tree operation → history (pure, utils/history.ts) →
 * dirty, autosave scheduled, listeners told.
 */
export function provideEditor(): Editor {
  const toast = useToast()
  const confirm = useConfirm()
  const { t } = useI18n()

  const state = ref<EditorState>({
    page: null,
    tree: [],
    selectedId: null,
    hoveredId: null,
    dirty: false,
    autosave: 'idle',
    baseVersionId: null,
    lastSavedAt: null,
    issues: []
  })
  // Trees are immutable: keep them out of deep reactivity.
  const history = shallowRef<History>(emptyHistory())
  const listeners: ((tree: BlockTree) => void)[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let saving: Promise<boolean> | null = null

  function setTree(next: History) {
    history.value = next
    state.value.tree = next.tree
    state.value.dirty = true
    for (const listener of listeners) listener(next.tree)
    scheduleAutosave()
  }

  /** Runs a tree operation; impossible operations become a toast, not an exception. */
  function apply(operation: (tree: BlockTree) => BlockTree, key: string | null = null): boolean {
    try {
      const next = operation(history.value.tree)
      if (next === history.value.tree) return false
      setTree(commit(history.value, next, key))
      return true
    } catch (error) {
      if (!(error instanceof TreeOperationError)) throw error
      toast.add({ title: t('pages.editor.cannotDoThat'), description: error.message, color: 'warning' })
      return false
    }
  }

  function scheduleAutosave() {
    if (state.value.autosave === 'conflict') return
    state.value.autosave = 'pending'
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void save(), AUTOSAVE_DELAY_MS)
  }

  async function save(options: { overwrite?: boolean } = {}): Promise<boolean> {
    if (timer) clearTimeout(timer)
    timer = undefined
    const page = state.value.page
    if (!page || (!state.value.dirty && !options.overwrite)) return true
    if (state.value.autosave === 'conflict' && !options.overwrite) return false
    if (saving) await saving
    const tree = history.value.tree
    saving = (async () => {
      state.value.autosave = 'saving'
      try {
        const baseVersionId = options.overwrite ? (await $fetch<PageWithDraft>(`/api/pages/${page.id}`)).draft?.id ?? null : state.value.baseVersionId
        const version = await $fetch<PageVersion>(`/api/pages/${page.id}/draft`, { method: 'PUT', body: { content: tree, baseVersionId } })
        state.value.baseVersionId = version.id
        state.value.lastSavedAt = new Date()
        state.value.issues = []
        // Changes made while saving stay dirty and save next.
        state.value.dirty = history.value.tree !== tree
        state.value.autosave = state.value.dirty ? 'pending' : 'saved'
        if (state.value.dirty) scheduleAutosave()
        return true
      } catch (error) {
        const api = apiErrorOf(error)
        if (api?.code === 'CONFLICT') {
          state.value.autosave = 'conflict'
        } else {
          state.value.autosave = 'error'
          state.value.issues = [...api?.issues ?? []]
          if (!api?.issues?.length) toast.add({ title: t('pages.editor.saveFailed'), description: apiErrorMessage(error), color: 'error' })
        }
        return false
      } finally {
        saving = null
      }
    })()
    return saving
  }

  function contains(root: BlockNode, id: string | null): boolean {
    return !!id && !!findBlock([root], id)
  }

  const editor: Editor = {
    state,
    canUndo: computed(() => history.value.undo.length > 0),
    canRedo: computed(() => history.value.redo.length > 0),

    load(page) {
      if (timer) clearTimeout(timer)
      const tree = page.draft?.content ?? []
      history.value = emptyHistory(tree)
      Object.assign(state.value, {
        page,
        tree,
        selectedId: null,
        hoveredId: null,
        dirty: false,
        autosave: 'idle',
        baseVersionId: page.draft?.id ?? null,
        issues: []
      } satisfies Partial<EditorState>)
      for (const listener of listeners) listener(tree)
    },

    insert(type, position) {
      const node = createBlockNode(type)
      if (apply(tree => insertBlock(tree, node, position))) state.value.selectedId = node.id
    },
    move(id, position) {
      apply(tree => moveBlock(tree, id, position))
    },
    moveBy(id, delta) {
      const found = findBlock(history.value.tree, id)
      if (!found) return
      const siblings = found.parent?.children ?? history.value.tree
      const index = found.index + delta
      if (index < 0 || index >= siblings.length) return
      apply(tree => moveBlock(tree, id, { parentId: found.parent?.id ?? null, index }))
    },
    duplicate(id) {
      let copyId: string | null = null
      if (apply((tree) => {
        const result = duplicateBlock(tree, id)
        copyId = result.id
        return result.tree
      })) state.value.selectedId = copyId
    },
    remove(id) {
      const found = findBlock(history.value.tree, id)
      if (found && apply(tree => removeBlock(tree, id)) && contains(found.node, state.value.selectedId)) state.value.selectedId = null
    },
    updateProps(id, props) {
      apply(tree => updateBlock(tree, id, { props }), `props:${id}`)
    },
    async setVariant(id, variant) {
      const found = findBlock(history.value.tree, id)
      if (!found) return
      const wanted = getBlock(found.node.type)?.nesting?.childrenPerVariant?.[variant]
      const children = found.node.children ?? []
      if (wanted !== undefined && wanted < children.length && children.slice(wanted).some(child => child.children?.length)) {
        const ok = await confirm({
          title: t('pages.editor.removeColumns.title'),
          description: t('pages.editor.removeColumns.description'),
          confirmLabel: t('pages.editor.removeColumns.confirm'),
          danger: true
        })
        if (!ok) return
      }
      apply((tree) => {
        let next = updateBlock(tree, id, { variant })
        if (wanted === undefined) return next
        // Exact child counts (columns): grow with the default child type, shrink from the end.
        const childType = getBlock(found.node.type)?.nesting?.defaultChildren?.[0] ?? 'column'
        const current = findBlock(next, id)!.node.children ?? []
        const replace = (nodes: BlockTree): BlockTree => nodes.map(node => node.id === id
          ? { ...node, children: [...current.slice(0, wanted), ...Array.from({ length: Math.max(0, wanted - current.length) }, () => createBlockNode(childType))] }
          : node.children ? { ...node, children: replace(node.children) } : node)
        next = replace(next)
        return next
      })
    },

    undo() {
      const next = undoHistory(history.value)
      if (next === history.value) return
      setTree(next)
      if (state.value.selectedId && !findBlock(next.tree, state.value.selectedId)) state.value.selectedId = null
    },
    redo() {
      const next = redoHistory(history.value)
      if (next === history.value) return
      setTree(next)
      if (state.value.selectedId && !findBlock(next.tree, state.value.selectedId)) state.value.selectedId = null
    },
    select: (id) => {
      state.value.selectedId = id
    },
    hover: (id) => {
      state.value.hoveredId = id
    },
    save,
    onChange: listener => void listeners.push(listener),
    async reload() {
      const page = state.value.page
      if (page) editor.load(await $fetch<PageWithDraft>(`/api/pages/${page.id}`))
    }
  }

  defineShortcuts({
    meta_z: () => editor.undo(),
    meta_shift_z: () => editor.redo(),
    meta_s: { usingInput: true, handler: () => void save() },
    meta_d: () => state.value.selectedId && editor.duplicate(state.value.selectedId),
    delete: () => state.value.selectedId && editor.remove(state.value.selectedId),
    backspace: () => state.value.selectedId && editor.remove(state.value.selectedId),
    escape: () => editor.select(null),
    alt_arrowup: () => state.value.selectedId && editor.moveBy(state.value.selectedId, -1),
    alt_arrowdown: () => state.value.selectedId && editor.moveBy(state.value.selectedId, 1)
  })

  // Never lose a pending autosave: flush it when leaving the editor or the tab.
  onBeforeRouteLeave(async () => {
    if (state.value.dirty) await save()
    return true
  })
  useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => {
    if (!state.value.dirty) return
    void save()
    event.preventDefault()
  })
  onBeforeUnmount(() => timer && clearTimeout(timer))

  provide(EditorKey, editor)
  return editor
}

/** The editor provided by the closest `provideEditor()`. Throws outside the editor page. */
export function useEditor(): Editor {
  const editor = inject(EditorKey)
  if (!editor) throw new Error('useEditor() must be used inside the page editor (provideEditor)')
  return editor
}
