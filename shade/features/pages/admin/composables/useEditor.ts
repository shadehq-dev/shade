import { type BlockNode, type BlockTree, blockView, createBlockNode, duplicateBlock, findBlock, getBlock, insertBlock, moveBlock, removeBlock, toNodeTree, TreeOperationError, updateBlock, withTreeItemIds, type BlockPosition } from '../../../../blocks'
import type { ValidationIssue } from '../../../../platform/common'
import type { PageVersion, PageWithDraft } from '../../shared/pages'
import type { Entry } from '../../../entries/shared'
import { toTranslation } from '../../../entries/shared'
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
  /**
   * The language being edited when it is not the default (decision 0015), else null. Then the tree is the content
   * in that language (untranslated text shows the default), only text can change, and saves store that
   * language's text.
   */
  language: string | null
  /** In another language: paths of text not translated yet (`content.0.props.headline`, `title`). */
  missing: ReadonlySet<string>
  /** In another language: the page's other text (title, slug, SEO) in that language. */
  text: Record<string, unknown> | null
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
  /**
   * Removes a block; clears the selection if it was inside the removed subtree. A block with children asks first,
   * however it is removed (inspector, outline menu, Delete or Backspace).
   */
  remove(id: string): Promise<void>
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
  /** Edits another language (`null`: the default). Saves pending changes first. */
  setLanguage(code: string | null): Promise<void>
  /** In another language: changes the page's title, slug or SEO text (`{ title }`, `{ seo: { … } }`). */
  updateText(patch: Record<string, unknown>): void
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
    issues: [],
    language: null,
    missing: new Set(),
    text: null
  })
  /** In another language: the entry as loaded, to tell untouched fallback text from edits. */
  let loaded: Record<string, unknown> = {}
  const { bySlug } = useCollections()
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

  /** Structure is the same in every language: it changes in the default language only. */
  function structureLocked(): boolean {
    if (!state.value.language) return false
    toast.add({ title: t('pages.editor.languageStructure.title'), description: t('pages.editor.languageStructure.description'), color: 'warning' })
    return true
  }

  /** Shows an entry read or saved in another language. */
  function showLanguage(entry: Entry) {
    const { content, ...text } = entry.data
    loaded = structuredClone(entry.data)
    state.value.text = structuredClone(text)
    state.value.missing = new Set(entry.meta.missing ?? [])
    state.value.baseVersionId = entry.meta.latestVersionId
  }

  /** Saves the text of the language being edited (`PUT /api/pages/:id/language`, the entries API's translation save). */
  async function saveLanguage(pageId: string, tree: BlockTree): Promise<void> {
    const fields = bySlug.get('pages')?.fields ?? []
    const data = { ...state.value.text, content: tree }
    const entry = await $fetch<Entry>(`/api/pages/${pageId}/language`, {
      method: 'PUT',
      body: { data: toTranslation(fields, data, loaded, state.value.missing), baseVersionId: state.value.baseVersionId, locale: state.value.language }
    })
    showLanguage(entry)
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
        if (options.overwrite) state.value.baseVersionId = (await $fetch<PageWithDraft>(`/api/pages/${page.id}`)).draft?.id ?? null
        if (state.value.language) {
          await saveLanguage(page.id, tree)
        } else {
          // The editor works on the block view; the page stores a node tree (decision 0058).
          const version = await $fetch<PageVersion>(`/api/pages/${page.id}/draft`, { method: 'PUT', body: { content: toNodeTree(tree), baseVersionId: state.value.baseVersionId } })
          state.value.baseVersionId = version.id
        }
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
      // Repeater items of older content get their ids now, so every save of this session sends the same ones.
      // The editor works on the block view of the stored node tree (decision 0058), until the website editor (C9).
      const tree = withTreeItemIds(blockView(page.draft?.content))
      history.value = emptyHistory(tree)
      Object.assign(state.value, {
        page,
        tree,
        selectedId: null,
        hoveredId: null,
        dirty: false,
        autosave: 'idle',
        baseVersionId: page.draft?.id ?? null,
        issues: [],
        language: null,
        missing: new Set(),
        text: null
      } satisfies Partial<EditorState>)
      for (const listener of listeners) listener(tree)
    },

    insert(type, position) {
      if (structureLocked()) return
      const node = createBlockNode(type)
      if (apply(tree => insertBlock(tree, node, position))) state.value.selectedId = node.id
    },
    move(id, position) {
      if (structureLocked()) return
      apply(tree => moveBlock(tree, id, position))
    },
    moveBy(id, delta) {
      if (structureLocked()) return
      const found = findBlock(history.value.tree, id)
      if (!found) return
      const siblings = found.parent?.children ?? history.value.tree
      const index = found.index + delta
      if (index < 0 || index >= siblings.length) return
      apply(tree => moveBlock(tree, id, { parentId: found.parent?.id ?? null, index }))
    },
    duplicate(id) {
      if (structureLocked()) return
      let copyId: string | null = null
      if (apply((tree) => {
        const result = duplicateBlock(tree, id)
        copyId = result.id
        return result.tree
      })) state.value.selectedId = copyId
    },
    async remove(id) {
      if (structureLocked()) return
      const found = findBlock(history.value.tree, id)
      if (!found) return
      if (found.node.children?.length) {
        const ok = await confirm({
          title: t('pages.editor.removeContainer.title', { name: getBlock(found.node.type)?.label ?? found.node.type }),
          description: t('pages.editor.removeContainer.description'),
          confirmLabel: t('common.actions.remove'),
          danger: true
        })
        if (!ok) return
      }
      if (apply(tree => removeBlock(tree, id)) && contains(found.node, state.value.selectedId)) state.value.selectedId = null
    },
    updateProps(id, props) {
      apply(tree => updateBlock(tree, id, { props }), `props:${id}`)
    },
    async setVariant(id, variant) {
      if (structureLocked()) return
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
      if (!page) return
      const language = state.value.language
      editor.load(await $fetch<PageWithDraft>(`/api/pages/${page.id}`))
      if (language) await editor.setLanguage(language)
    },
    async setLanguage(code) {
      const page = state.value.page
      if (!page || code === state.value.language) return
      if (state.value.dirty && !(await save())) return
      if (!code) {
        await editor.reload()
        return
      }
      const entry = await $fetch<Entry>(`/api/collections/pages/${page.id}`, { query: { locale: code } })
      if (timer) clearTimeout(timer)
      const tree: BlockTree = blockView(entry.data.content)
      history.value = emptyHistory(tree)
      Object.assign(state.value, { tree, language: code, dirty: false, autosave: 'idle', issues: [] } satisfies Partial<EditorState>)
      showLanguage(entry)
      for (const listener of listeners) listener(tree)
    },
    updateText(patch) {
      if (!state.value.text) return
      state.value.text = { ...state.value.text, ...patch }
      state.value.dirty = true
      scheduleAutosave()
    }
  }

  defineShortcuts({
    meta_z: () => editor.undo(),
    meta_shift_z: () => editor.redo(),
    meta_s: { usingInput: true, handler: () => void save() },
    meta_d: () => state.value.selectedId && editor.duplicate(state.value.selectedId),
    delete: () => state.value.selectedId && void editor.remove(state.value.selectedId),
    backspace: () => state.value.selectedId && void editor.remove(state.value.selectedId),
    alt_arrowup: () => state.value.selectedId && editor.moveBy(state.value.selectedId, -1),
    alt_arrowdown: () => state.value.selectedId && editor.moveBy(state.value.selectedId, 1)
  })
  // Escape deselects, but not through defineShortcuts: that prevents the event's default, and an open menu, popover or
  // modal only closes on an Escape that is not prevented. While one is open, Escape is theirs.
  useEventListener(document, 'keydown', (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[data-dismissable-layer]')) return
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]')) return
    editor.select(null)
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
