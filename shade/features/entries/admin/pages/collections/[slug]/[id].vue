<script setup lang="ts">
import { buildEntrySchema, plainText, publishButtonOf, publishStateOf, toTranslation } from '../../../../shared'
import { hasTranslatable } from '../../../../../../fields'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Entry } from '../../../../shared/entries'
import type { ValidationIssue } from '../../../../../../kernel/common'

/**
 * Generic edit screen for an entry: `new`, an entry id, or `singleton`.
 * - Load: `new` → field defaults; `singleton` → GET /api/collections/:slug/singleton; else GET …/:id.
 * - Save: `new` → POST, then the URL becomes the new id; otherwise PUT …/:id { data, baseVersionId }. A 409 means
 *   someone else saved in between: the editor can reload their version or keep editing.
 * - Publish / unpublish / delete per can(); version history; unsaved-changes guard; Ctrl+S saves.
 * - The publish bar shows one publish state (`publishStateOf`: new, draft, published, changed): Publish, Publish changes,
 *   or Published (nothing to publish); a publish or unpublish under way is `busy`, so a second click does nothing.
 * - Languages (decision 0005): with other site languages and translatable fields, a switch edits another language
 *   (`?language=en`). The entry loads with `?locale=en`; text that is not translated yet shows the default
 *   language with a warning; a save sends only that language's text (`locale`), the rest is locked. Translated text
 *   whose default-language text changed since is out of date (`meta.outdated`, decision 0005 point 7.1): it shows that
 *   text and Mark as done; saving the field's translation changed clears it too.
 * - Who else has it open (decision 0010 point 24): their initials in the header, and a notice with Reload as soon as
 *   one of them saves (`useEntryPresence`), before a save of this editor would meet the conflict.
 * - Field rules of the member's custom role (decision 0006 point 16): hidden fields are not shown, read-only ones are
 *   disabled; a save sends neither, and the server keeps them as stored.
 * - Entry limits of the member's custom role (decision 0006 point 17): an entry outside them (`meta.limited`) is shown
 *   to view, with a note, and nothing that changes it is offered. Admins see and change the entry's groups.
 * - Plugins (decision 0009; E4): their panels beside the form, their actions next to Publish and their chips in the
 *   status row (`admin.panels`, `entryActions`, `entryChips`).
 */
const { t } = useI18n()
const route = useRoute()
const { bySlug } = useCollections()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const undoToast = useUndoToast()
const router = useRouter()
const { languages, load: loadLanguages, nameOf } = useLanguages()

const collection = computed(() => bySlug.get(String(route.params.slug)))
if (!collection.value) throw createError({ statusCode: 404, statusMessage: t('entries.errors.unknownCollection'), fatal: true })
const slug = collection.value.slug

const id = computed(() => String(route.params.id))
const isNew = computed(() => id.value === 'new')
const isSingleton = computed(() => !!collection.value?.singleton)
const drafts = computed(() => collection.value?.drafts !== false)
const fieldRules = useFieldRules(slug)

const entry = ref<Entry | null>(null)
const data = ref<Record<string, unknown>>({})
const dirty = ref(false)
const issues = ref<ValidationIssue[]>([])
const saving = ref(false)
/** A publish or unpublish under way: its button shows it, and the bar's buttons wait. */
const busy = ref<'publishing' | 'unpublishing' | null>(null)
/** Bumped when the status row's parts (schedule, release) should read again: after a publish or unpublish. */
const refreshes = ref(0)
const historyOpen = ref(false)
/** The entry as loaded (in the current language), and the text in it that is not translated yet. */
const loaded = ref<Record<string, unknown>>({})
const missing = ref<ReadonlySet<string>>(new Set())
/** Translated text that is out of date (decision 0005 point 7.1). */
const outdated = ref<ReadonlySet<string>>(new Set())
const { others: present, savedBy: savedElsewhere, dismissSaved } = useEntryPresence(slug, computed(() => (isNew.value ? null : entry.value?.id ?? null)))

// Languages are optional here: without them (or without translatable fields) the editor works in the default language.
await loadLanguages().catch(() => null)
const translatable = computed(() => !!collection.value && hasTranslatable(collection.value.fields))
const languageItems = computed(() => {
  const site = languages.value
  if (!site || !site.others.length || !translatable.value || isNew.value) return []
  return [
    { label: nameOf(site.default), value: site.default },
    ...site.others.map(other => ({ label: other.visible ? nameOf(other.code) : t('entries.edit.hiddenLanguage', { language: nameOf(other.code) }), value: other.code }))
  ]
})
/** The other language being edited, or null for the default language. */
const language = computed(() => {
  const code = route.query.language
  return typeof code === 'string' && code !== languages.value?.default && languageItems.value.some(item => item.value === code) ? code : null
})
/** The default language's data while translating: fields translated line by line show it next to each line. */
const defaults = ref<Record<string, unknown>>({})
const translating = computed(() => language.value && languages.value
  ? {
      language: nameOf(language.value),
      defaultLanguage: nameOf(languages.value.default),
      missing: missing.value,
      defaultAt: (path: string) => valueAt(defaults.value, path),
      outdated: outdated.value,
      sourceTextAt: (path: string) => plainText(valueAt(defaults.value, path)),
      markDone: verb('update') ? markDone : undefined
    }
  : null)

/** Marks an out-of-date translated field as done: its translation stays, and it is up to date again. */
async function markDone(path: string) {
  try {
    const answer = await $fetch<{ outdated: string[] }>(`${entryPath.value}/translations/done`, { method: 'POST', body: { locale: language.value, path } })
    outdated.value = new Set(answer.outdated)
    toast.add({ title: t('entries.edit.markedDone'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('entries.edit.markDoneFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function switchLanguage(code: string) {
  const next = code === languages.value?.default ? undefined : code
  if (next === (language.value ?? undefined)) return
  if (dirty.value && !(await confirm({ title: t('app.unsaved.title'), description: t('app.unsaved.description'), confirmLabel: t('app.unsaved.discard'), cancelLabel: t('app.unsaved.keepEditing'), danger: true }))) return
  dirty.value = false
  await router.replace({ query: { ...route.query, language: next } })
}

useSeoMeta({ title: () => isNew.value ? t('entries.list.new', { name: collection.value?.labels.singular }) : collection.value?.labels.singular ?? t('entries.edit.fallbackTitle') })

/** Whether the member may do this with the entry: the collection's action, and for a change its entry limit too. */
const verb = (v: 'update' | 'publish' | 'delete' | 'create') => can(`collections.${slug}.${v}` as never) && (v === 'create' || !entry.value?.meta.limited)

const entryPath = computed(() => `/api/collections/${slug}/${entry.value?.id ?? (isSingleton.value ? '1' : id.value)}`)
const titleField = computed(() => collection.value?.titleField ?? collection.value?.fields.find(field => field.kind === 'text')?.name)
const title = computed(() => {
  if (isNew.value) return t('entries.list.new', { name: collection.value?.labels.singular.toLowerCase() })
  // A singleton (navigation, footer) is named after its collection, not after its first text field.
  if (isSingleton.value) return collection.value?.labels.singular ?? t('entries.edit.fallbackTitle')
  const value = titleField.value ? data.value[titleField.value] : null
  return typeof value === 'string' && value.trim() ? value : collection.value?.labels.singular ?? t('entries.edit.fallbackTitle')
})

/** Bumped by every load and by a publish's or unpublish's answer: an older load that answers late is dropped. */
let loadSeq = 0

async function load() {
  const seq = ++loadSeq
  issues.value = []
  if (isNew.value) {
    entry.value = null
    data.value = buildEntrySchema(collection.value!, 'draft').parse({}) as Record<string, unknown>
  } else {
    const path = isSingleton.value ? `/api/collections/${slug}/singleton` : `/api/collections/${slug}/${id.value}`
    let fetched: Entry
    try {
      fetched = await $fetch<Entry>(path, { query: language.value ? { locale: language.value } : {} })
      defaults.value = language.value ? structuredClone((await $fetch<Entry>(path)).data) : {}
    } catch (error) {
      throw createError({ statusCode: apiErrorOf(error)?.code === 'NOT_FOUND' ? 404 : 500, statusMessage: apiErrorMessage(error), fatal: true })
    }
    if (seq !== loadSeq) return
    show(fetched)
  }
  dirty.value = false
}

/** Shows an entry read or saved in the current language. */
function show(fetched: Entry) {
  // Clone the plain response: `entry` is reactive, and structuredClone cannot copy proxies.
  data.value = structuredClone(fetched.data)
  loaded.value = structuredClone(fetched.data)
  missing.value = new Set(fetched.meta.missing ?? [])
  outdated.value = new Set(fetched.meta.outdated ?? [])
  entry.value = fetched
  // What another member saved is in this one now, or this one was saved on top of it.
  dismissSaved()
}
await load()
watch([id, language], () => load())

/**
 * The plugins' panels beside this editor (decision 0009), and their actions and chips (`PluginEntrySlots`, E4). One
 * that changed the entry through the API asks for it to be loaded again; with unsaved changes the editor keeps them,
 * and saving meets the usual conflict instead.
 */
const panels = usePluginParts().panelsFor(() => slug)
async function onPanelChanged() {
  if (!dirty.value) await load()
}

function onChange(value: Record<string, unknown>) {
  data.value = value
  dirty.value = true
}

useUnsavedGuard(dirty)

/**
 * Someone else saved meanwhile: the same three ways out as in the page editor. Reload their version (yours is lost),
 * overwrite theirs with yours (a save on top of their version: theirs stays in the history), or copy yours first.
 */
const conflictOpen = ref(false)
/** What met the conflict: after Overwrite with mine, a publish goes on. */
const conflictAfter = ref<'save' | 'publish'>('save')
async function reloadTheirs() {
  conflictOpen.value = false
  dirty.value = false
  await load()
}
async function overwriteWithMine() {
  conflictOpen.value = false
  const path = isSingleton.value ? `/api/collections/${slug}/singleton` : entryPath.value
  let theirs: Entry
  try {
    theirs = await $fetch<Entry>(path, { query: language.value ? { locale: language.value } : {} })
  } catch (error) {
    toast.add({ title: t('entries.edit.saveFailed'), description: apiErrorMessage(error), color: 'error' })
    return
  }
  if (entry.value) entry.value = { ...entry.value, meta: { ...entry.value.meta, latestVersionId: theirs.meta.latestVersionId, updatedAt: theirs.meta.updatedAt } }
  if (await save() && conflictAfter.value === 'publish') await publish()
}
async function copyMine() {
  await navigator.clipboard.writeText(JSON.stringify(data.value, null, 2))
  toast.add({ title: t('entries.edit.conflict.copied'), color: 'success' })
}

/** Shows issues next to their fields, or a toast for everything else. Returns true when it was a conflict. */
async function handleSaveError(error: unknown, action: 'save' | 'publish'): Promise<void> {
  const failed = action === 'save' ? t('entries.edit.saveFailed') : t('entries.edit.publishFailed')
  const api = apiErrorOf(error)
  // With drafts the version changed (`changedElsewhere`); without them the entry's last save (`changedMeanwhile`).
  if ((api?.code === 'CONFLICT' && api.key === 'entries.errors.changedElsewhere') || isChangedMeanwhile(error)) {
    conflictAfter.value = action
    conflictOpen.value = true
    return
  }
  if (api?.issues?.length) {
    issues.value = [...api.issues]
    toast.add({ title: failed, description: t('entries.edit.checkFields'), color: 'error' })
    return
  }
  toast.add({ title: failed, description: apiErrorMessage(error), color: 'error' })
}

/** Pending changes are saved before a review request (decision 0012); false when saving failed. */
const saveFirst = async () => !dirty.value || await save()

/** The save under way, if any. */
let inFlight: Promise<boolean> | null = null

/**
 * Saves the form. A save asked for while one is under way (Publish clicked right after Save draft, Ctrl+S twice)
 * waits for it and then saves what changed meanwhile, instead of being dropped: a publish right after a save
 * used to do nothing at all while the save was still on its way.
 */
async function save(): Promise<boolean> {
  if (inFlight) {
    const ok = await inFlight
    return !ok || !dirty.value ? ok : save()
  }
  inFlight = send().finally(() => {
    inFlight = null
  })
  return inFlight
}

async function send(): Promise<boolean> {
  saving.value = true
  issues.value = []
  try {
    if (isNew.value) {
      const created = await $fetch<Entry>(`/api/collections/${slug}`, { method: 'POST', body: { data: withoutLocked(data.value, fieldRules.value) } })
      dirty.value = false
      toast.add({ title: drafts.value ? t('entries.edit.draftSaved') : t('entries.edit.saved'), color: 'success' })
      await navigateTo(`/collections/${slug}/${created.id}`, { replace: true })
      return true
    }
    // What this form started from: the latest version, or without drafts (no versions) the last save's time.
    const base = { baseVersionId: entry.value?.meta.latestVersionId ?? null, ...(drafts.value || !entry.value ? {} : { baseUpdatedAt: entry.value.meta.updatedAt }) }
    const sent = data.value
    const saved = await $fetch<Entry>(entryPath.value, {
      method: 'PUT',
      body: language.value
        ? { data: toTranslation(collection.value!.fields.filter(field => !fieldRules.value[field.name]), sent, loaded.value, missing.value), ...base, locale: language.value }
        : { data: withoutLocked(sent, fieldRules.value), ...base }
    })
    // Changes typed while saving stay in the form, unsaved (EntryForm emits a new object for every change).
    const typed = data.value
    show(saved)
    if (typed !== sent) data.value = typed
    dirty.value = typed !== sent
    toast.add({ title: drafts.value ? t('entries.edit.draftSaved') : t('entries.edit.saved'), color: 'success' })
    return true
  } catch (error) {
    await handleSaveError(error, 'save')
    return false
  } finally {
    saving.value = false
  }
}

async function publish() {
  if (busy.value) return
  busy.value = 'publishing'
  try {
    // The form stays dirty while a save is under way: save() then waits for it, and the version just saved is published.
    if (dirty.value && !(await save())) return
    if (isNew.value) return
    const published = await $fetch<Entry>(`${entryPath.value}/publish`, { method: 'POST', body: {} })
    loadSeq++
    entry.value = published
    issues.value = []
    refreshes.value++
    toast.add({ title: t('entries.edit.published'), description: collection.value?.publicApi ? t('entries.edit.siteWillRebuild') : undefined, color: 'success' })
  } catch (error) {
    await handleSaveError(error, 'publish')
  } finally {
    busy.value = null
  }
}

async function unpublish() {
  const ok = await confirm({ title: t('entries.edit.unpublishConfirm', { name: collection.value?.labels.singular.toLowerCase() }), confirmLabel: t('entries.actions.unpublish'), danger: true })
  if (!ok || busy.value) return
  busy.value = 'unpublishing'
  try {
    const unpublished = await $fetch<Entry>(`${entryPath.value}/unpublish`, { method: 'POST' })
    loadSeq++
    entry.value = unpublished
    refreshes.value++
    toast.add({ title: t('entries.edit.unpublished'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('entries.edit.unpublishFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}

/** Moves the entry to the trash at once: it loses nothing, and Undo in the toast puts it back (decision 0005 point 14). */
async function remove() {
  try {
    const restorePath = `/api/trash/entries/${slug}/${entry.value?.id ?? id.value}/restore`
    const editorPath = route.fullPath
    await $fetch(entryPath.value, { method: 'DELETE' })
    dirty.value = false
    // It went to the trash (decision 0005 point 14): Undo puts it back and opens it again.
    undoToast(t('entries.edit.deleted'), async () => {
      try {
        await $fetch(restorePath, { method: 'POST' })
        await navigateTo(editorPath)
      } catch (error) {
        toast.add({ title: t('entries.edit.restoreFailed'), description: apiErrorMessage(error), color: 'error' })
      }
    })
    await navigateTo(`/collections/${slug}`)
  } catch (error) {
    toast.add({ title: t('entries.edit.deleteFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Another member saved meanwhile: their version, in place of this one's unsaved changes. */
async function reloadSaved() {
  dirty.value = false
  await load()
}

async function onRestored() {
  dirty.value = false
  await load()
}

/** Before a restore: unsaved changes would be replaced by the restored version, so ask first. */
async function confirmBeforeRestore(): Promise<boolean> {
  if (!dirty.value) return true
  return confirm({ title: t('app.unsaved.title'), description: t('entries.edit.restoreUnsaved'), confirmLabel: t('entries.edit.restoreAnyway'), danger: true })
}

defineShortcuts({
  meta_s: {
    usingInput: true,
    handler: () => {
      if (dirty.value && verb(isNew.value ? 'create' : 'update')) void save()
    }
  }
})

const moreActions = computed<DropdownMenuItem[]>(() => [
  ...(drafts.value && !isNew.value && entry.value?.meta.latestVersionId
    ? [{ label: t('entries.edit.history'), icon: 'i-lucide-history', onSelect: () => { historyOpen.value = true } }]
    : []),
  ...(drafts.value && entry.value?.meta.status === 'published' && verb('publish')
    ? [{ label: t('entries.actions.unpublish'), icon: 'i-lucide-eye-off', onSelect: unpublish }]
    : []),
  ...(!isNew.value && !isSingleton.value && verb('delete')
    ? [{ type: 'separator' as const }, { label: t('common.actions.delete'), icon: 'i-lucide-trash', color: 'error' as const, onSelect: remove }]
    : [])
])

const publishState = computed(() => publishStateOf({ isNew: isNew.value, dirty: dirty.value, status: entry.value?.meta.status, hasUnpublishedChanges: entry.value?.meta.hasUnpublishedChanges }))
const publishButton = computed(() => publishButtonOf(publishState.value, dirty.value))

/** Takes the editor to the first field a save or publish refused, and puts the cursor in it. */
function showFirstIssue() {
  const field = document.querySelector<HTMLElement>('[aria-invalid="true"]')
  field?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  field?.focus({ preventScroll: true })
}

const [DefineStatus, ReuseStatus] = createReusableTemplate()
/**
 * The language and the status go in the navbar when the editor itself is wide enough (896 px), otherwise in a row of
 * their own: measured on the editor, not the window, since a plugin's panel may share the screen with it. From 576 px
 * of editor the title keeps at least `TITLE_MIN` (or its whole text, if shorter), and the buttons show their labels
 * only while that fits: the title is the last to give way. Narrower, the buttons show icons only and the title takes what is left. Until the editor is measured, its
 * width is guessed from the window, so the status does not jump on load.
 */
const TITLE_MIN = 160
const header = useTemplateRef<HTMLElement>('header')
const { width: headerWidth } = useElementSize(header, { width: guessEditorWidth(), height: 0 })
const wide = computed(() => headerWidth.value >= 896)
/** A part of the navbar (`root`, `left`, `title`, `right`), not of the status row below it. */
function navbarPart(name: string): HTMLElement | null {
  const root = header.value?.querySelector<HTMLElement>('[data-slot="root"]') ?? null
  if (name === 'root' || !root) return root
  return root.querySelector<HTMLElement>(name === 'title' ? '[data-slot="title"]' : `:scope > [data-slot="${name}"]`)
}
const { width: buttonsWidth } = useElementSize(() => navbarPart('right'), undefined, { box: 'border-box' })
/** The title's minimum width: `TITLE_MIN`, or its whole text when that is shorter. */
const titleMin = ref(TITLE_MIN)
const roomForLabels = ref(true)
const labels = computed(() => headerWidth.value >= 576 && roomForLabels.value)
/** How much wider the buttons are with their labels, measured when the labels last gave way. */
let labelsWidth = Infinity

/**
 * The editor's width before it is measured: the window, less the sidebar (15rem unless resized) from `lg` up.
 */
function guessEditorWidth(): number {
  if (!import.meta.client) return 0
  const width = window.innerWidth
  if (width < 1024) return width
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const sidebar = document.getElementById('dashboard-sidebar-default')?.offsetWidth ?? 15 * rem
  return width - sidebar
}

/** The room the navbar leaves the title next to the leading button and the buttons, as they are now. */
function titleRoom(): number | null {
  const root = navbarPart('root')
  const left = navbarPart('left')
  const right = navbarPart('right')
  if (!root || !left || !right) return null
  const px = (value: string) => Number.parseFloat(value) || 0
  const rootStyle = getComputedStyle(root)
  const leading = [...left.children].filter(child => child.getAttribute('data-slot') !== 'title') as HTMLElement[]
  const leadingWidth = leading.reduce((sum, element) => sum + element.offsetWidth + px(getComputedStyle(left).columnGap), 0)
  return root.clientWidth - px(rootStyle.paddingLeft) - px(rootStyle.paddingRight) - px(rootStyle.columnGap) - leadingWidth - right.offsetWidth
}

watch([headerWidth, buttonsWidth, title], async () => {
  await nextTick()
  const titleText = navbarPart('title')
  const room = titleRoom()
  if (!titleText || room === null) return
  // The whole text's width, whatever the title's box is (it is at least `titleMin` wide).
  const range = document.createRange()
  range.selectNodeContents(titleText)
  titleMin.value = Math.min(TITLE_MIN, Math.ceil(range.getBoundingClientRect().width))
  if (labels.value && room < titleMin.value) {
    const withLabels = navbarPart('right')!.offsetWidth
    roomForLabels.value = false
    await nextTick()
    labelsWidth = withLabels - (navbarPart('right')?.offsetWidth ?? 0)
  } else if (!roomForLabels.value && room - labelsWidth >= titleMin.value) {
    roomForLabels.value = true
  }
}, { flush: 'post' })
</script>

<template>
  <!-- The language select and the status: in the navbar on a wide editor (896 px), otherwise in a row of their own. -->
  <DefineStatus>
    <USelect
      v-if="languageItems.length"
      :model-value="language ?? languages?.default"
      :items="languageItems"
      icon="i-lucide-languages"
      :aria-label="t('entries.edit.language')"
      class="w-44"
      data-testid="entry-language"
      @update:model-value="switchLanguage(String($event))"
    />
    <UBadge
      v-if="dirty"
      color="warning"
      variant="subtle"
      :label="t('entries.edit.unsaved')"
    />
    <UBadge
      v-else-if="drafts && entry?.meta.status === 'published' && entry.meta.hasUnpublishedChanges"
      color="neutral"
      variant="subtle"
      :label="t('entries.edit.unpublishedChanges')"
    />
    <UBadge
      v-else-if="drafts && entry"
      :color="entry.meta.status === 'published' ? 'success' : 'neutral'"
      variant="subtle"
      class="capitalize"
      :label="entry.meta.status === 'published' ? t('entries.status.published') : t('entries.status.draft')"
    />
    <UButton
      v-if="issues.length"
      color="error"
      variant="soft"
      size="sm"
      icon="i-lucide-circle-alert"
      :label="t('entries.edit.needsAttention', { count: issues.length }, issues.length)"
      data-testid="entry-issues"
      @click="showFirstIssue"
    />
    <ReleaseChip
      v-if="drafts && !isNew && entry && can('releases.read')"
      :id="entry.id"
      :key="`release-${refreshes}`"
      :collection="slug"
    />
    <!-- Plugins' chips (E4; experimental): read again after a publish or unpublish, as the release's. -->
    <PluginEntrySlots
      v-if="!isNew && entry"
      :key="`chips-${refreshes}`"
      kind="entry-chip"
      :collection="slug"
      :drafts="drafts"
      :entry="entry"
      :can-publish="verb('publish')"
      :dirty="dirty"
      @changed="onPanelChanged"
    />
  </DefineStatus>
  <UDashboardPanel :id="`entry-${collection?.slug}-${id}`">
    <template #header>
      <div ref="header" :style="{ '--title-min': `${titleMin}px` }">
        <UDashboardNavbar :title="title" :ui="{ title: headerWidth >= 576 ? 'min-w-(--title-min)' : '' }">
          <template #leading>
            <UButton
              v-if="!collection?.singleton"
              icon="i-lucide-arrow-left"
              color="neutral"
              variant="ghost"
              :to="`/collections/${collection?.slug}`"
              :aria-label="t('common.actions.back')"
              :title="t('common.actions.back')"
            />
            <UDashboardSidebarCollapse v-else />
          </template>
          <template #right>
            <EntryPresence v-if="present.length" :others="present" />
            <ReuseStatus v-if="wide" />
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-save"
              :label="drafts ? t('entries.edit.saveDraft') : t('common.actions.save')"
              :aria-label="drafts ? t('entries.edit.saveDraft') : t('common.actions.save')"
              :ui="labels ? { leadingIcon: 'hidden' } : { label: 'hidden' }"
              :loading="saving"
              :disabled="!dirty || !verb(isNew ? 'create' : 'update')"
              @click="save"
            />
            <PublishSchedule v-if="drafts && !isNew && entry && verb('publish')" :key="`schedule-${refreshes}`" :target="{ type: 'entry', collection: slug, id: entry.id }" />
            <ReleaseAdd v-if="drafts && !isNew && entry && can('releases.manage')" :id="entry.id" :collection="slug" />
            <!-- Plugins' actions next to Publish (E4; experimental), such as scheduling or adding to a release. -->
            <PluginEntrySlots
              v-if="!isNew && entry"
              :key="`actions-${refreshes}`"
              kind="entry-action"
              :collection="slug"
              :drafts="drafts"
              :entry="entry"
              :can-publish="verb('publish')"
              :dirty="dirty"
              @changed="onPanelChanged"
            />
            <!-- Core previews (C14): a collection with a public API, on a frontend with a preview route. -->
            <PreviewButton v-if="drafts && !isNew && entry && collection?.publicApi && can('content.read')" :target="{ collection: slug, id: entry.id, locale: language }" :save="saveFirst" />
            <UButton
              v-if="drafts && verb('publish')"
              :label="t(`entries.actions.${publishButton.label}`)"
              :aria-label="t(`entries.actions.${publishButton.label}`)"
              :ui="labels ? {} : { label: 'hidden' }"
              :icon="publishButton.enabled ? 'i-lucide-upload' : 'i-lucide-check'"
              :loading="busy === 'publishing'"
              :disabled="!publishButton.enabled || !!busy"
              data-testid="entry-publish"
              @click="publish"
            />
            <!-- Writers who may not publish submit for review instead (decision 0012). -->
            <ReviewSubmit
              v-else-if="drafts && !isNew && entry && verb('update')"
              :id="entry.id"
              :collection="slug"
              :save="saveFirst"
            />
            <UDropdownMenu v-if="moreActions.length" :items="moreActions" :content="{ align: 'end' }">
              <UButton
                icon="i-lucide-ellipsis-vertical"
                color="neutral"
                variant="ghost"
                :aria-label="t('common.actions.moreActions')"
                :title="t('common.actions.moreActions')"
              />
            </UDropdownMenu>
          </template>
        </UDashboardNavbar>
        <UDashboardToolbar v-if="!wide" data-testid="entry-status-row">
          <ReuseStatus />
        </UDashboardToolbar>
      </div>
    </template>

    <template #body>
      <!-- With plugins' panels for this collection (decision 0009), they go beside the form on a wide editor. -->
      <div :class="panels.length && entry && !isNew ? 'mx-auto flex w-full max-w-6xl flex-col gap-6 xl:flex-row xl:items-start' : 'contents'">
        <div class="mx-auto flex w-full max-w-2xl flex-col gap-4">
          <!-- The latest review request, for the writer (decision 0012). -->
          <ChangedMeanwhileAlert
            v-if="savedElsewhere !== undefined"
            test-id="entry-saved-elsewhere"
            :title="savedElsewhere ? t('presence.savedBy', { name: savedElsewhere }) : t('presence.savedBySomeone')"
            :description="t('presence.savedDescription')"
            @reload="reloadSaved"
          />
          <ReviewStatus v-if="drafts && entry && !isNew" :id="entry.id" :collection="slug" />
          <UAlert
            v-if="entry?.meta.limited"
            color="neutral"
            variant="subtle"
            icon="i-lucide-lock"
            :description="t('entries.edit.limited', { item: collection?.labels.singular.toLowerCase(), items: collection?.labels.plural.toLowerCase() })"
            data-testid="entry-limited"
          />
          <UAlert
            v-if="translating && missing.size"
            color="warning"
            variant="subtle"
            icon="i-lucide-languages"
            :title="t('entries.edit.missingTitle', { language: translating.language }, missing.size)"
            :description="t('entries.edit.missingDescription', { language: translating.defaultLanguage })"
          />
          <UAlert
            v-if="translating && outdated.size"
            color="warning"
            variant="subtle"
            icon="i-lucide-clock-alert"
            :title="t('entries.edit.outdatedTitle', { language: translating.language }, outdated.size)"
            :description="t('entries.edit.outdatedDescription', { language: translating.defaultLanguage })"
            data-testid="entry-outdated"
          />
          <EntryForm
            v-if="collection"
            :collection="collection"
            :model-value="data"
            :issues="issues"
            :translating="translating"
            :access="fieldRules"
            :published="!!entry?.meta.publishedVersionId"
            :disabled="!verb(isNew ? 'create' : 'update')"
            @update:model-value="onChange"
          />
          <EntryGroups v-if="entry && !isNew && !isSingleton && can('team.manage')" :collection="slug" :entry-id="entry.id" />
        </div>
        <PluginPanels
          v-if="entry && !isNew && panels.length"
          :collection="slug"
          :entry="entry"
          class="w-full xl:w-80 xl:shrink-0"
          @changed="onPanelChanged"
        />
      </div>
      <EditorVersionHistory
        v-if="entry && drafts"
        v-model:open="historyOpen"
        :base-path="entryPath"
        :published-version-id="entry.meta.publishedVersionId"
        :base-version-id="entry.meta.latestVersionId"
        :can-restore="verb('update')"
        :language="language"
        :before-restore="confirmBeforeRestore"
        @restored="onRestored"
      />
      <UModal v-model:open="conflictOpen" :title="t('entries.edit.conflict.title')" :description="drafts ? t('entries.edit.conflict.description') : t('entries.edit.conflict.descriptionLive')">
        <template #footer>
          <div class="flex w-full flex-wrap justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :label="t('entries.edit.conflict.copy')"
              @click="copyMine"
            />
            <UButton
              color="neutral"
              variant="outline"
              :label="t('entries.edit.conflict.reload')"
              @click="reloadTheirs"
            />
            <UButton :label="t('entries.edit.conflict.overwrite')" @click="overwriteWithMine" />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
