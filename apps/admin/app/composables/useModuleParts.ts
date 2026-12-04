import type { Action, AdminPartKind } from '@shadestack/core/schema'

/**
 * The modules' places in the admin (decision 0012): their dashboard widgets, entry panels, contact panels, settings
 * sections and the entry editor's and list's slots (E4), from server packages and development modules (useModuleContributions). Only what the signed-in editor may
 * see, of modules that are on:
 * - widgets, panels, contact and organisation panels: the editor may perform their `requires`;
 * - settings sections: module configuration, for admins only (`packages.manage`), whatever the module's own actions.
 * Hiding is a convenience: what a part reads or changes goes through the API, with the editor's own rights.
 */
export function useModuleParts() {
  const { parts: all, listActions: allListActions, entryColumns: allEntryColumns } = useModuleContributions()
  const enabled = useState<string[] | null>(STATE_KEYS.installedModuleSwitch, () => null)
  const can = useCan()

  /** What this editor sees: the module is on, and they may perform the part's action. */
  const shown = (kind: AdminPartKind) => computed(() => all.value.filter(part =>
    part.kind === kind && (enabled.value?.includes(part.plugin) ?? false) && can(part.requires as Action) && (kind !== 'settings' || can('packages.manage'))))

  const widgets = shown('widget')
  const panels = shown('panel')
  const contactPanels = shown('contact-panel')
  const organisationPanels = shown('organisation-panel')
  const settings = shown('settings')
  /** The buttons on every collection's list (experimental): of modules that are on; their pages check the rest. */
  const listActions = computed(() => allListActions.value.filter(action => enabled.value?.includes(action.plugin) ?? false))
  const entryActions = shown('entry-action')
  const entryChips = shown('entry-chip')
  /** Columns of modules that are on, which this editor may see (`requires`); their routes check the rest. */
  const entryColumns = computed(() => allEntryColumns.value.filter(column => (enabled.value?.includes(column.plugin) ?? false) && can(column.requires as Action)))
  /** Whether an entry slot shows on a collection: the ones it names, or every collection with drafts when it names none. */
  const onCollection = (slot: { collections: string[] }, collection: { slug: string, drafts: boolean } | undefined) =>
    !!collection && (slot.collections.length ? slot.collections.includes(collection.slug) : collection.drafts)
  return {
    widgets,
    listActions,
    settings,
    /** The panels on a contact of the People screen (decision 0002 point 24.5). */
    contactPanels,
    /** The panels on an organisation of the Organisations screen (decision 0009 point 28). */
    organisationPanels,
    /** The panels of one collection's entry editor. */
    /** One collection's entry panels: the ones that name it, and those on every collection (naming none). */
    panelsFor: (collection: () => string | undefined) => computed(() => panels.value.filter(panel => !!collection() && (!panel.collections.length || panel.collections.includes(collection()!)))),
    /** One collection's entry editor's actions (next to Publish) and chips (its status row), and its list's columns (E4; experimental). */
    entryActionsFor: (collection: () => { slug: string, drafts: boolean } | undefined) => computed(() => entryActions.value.filter(slot => onCollection(slot, collection()))),
    entryChipsFor: (collection: () => { slug: string, drafts: boolean } | undefined) => computed(() => entryChips.value.filter(slot => onCollection(slot, collection()))),
    entryColumnsFor: (collection: () => { slug: string, drafts: boolean } | undefined) => computed(() => entryColumns.value.filter(column => onCollection(column, collection())))
  }
}
