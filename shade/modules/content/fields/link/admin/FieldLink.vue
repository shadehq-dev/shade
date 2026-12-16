<script setup lang="ts">
import type { FieldOf } from '../../descriptor'
import { LinkValue } from '../../values'
import type { Paginated } from '../../../../../kernel/common'

/**
 * Link picker in a popover.
 * - Tabs "On the site" / "URL" (only those in `field.allow`, default both).
 * - On the site: an entry with a public address (cleanup step 4): a page, or an item of a collection with item pages
 *   (posts). The kind is chosen first (Pages by default), then a searchable select over
 *   `GET /api/collections/<slug>?search=` (title), and an optional anchor.
 * - URL: validated with the LinkValue schema (http(s), /, #, mailto:, tel:).
 * - "Open in new tab" toggle. A clear button sets `null`.
 */
/** An entry as the picker reads it from the collections API. */
interface Entry {
  id: string
  data: Record<string, unknown>
}

const props = defineProps<{ field: FieldOf<'link'>, path?: string }>()
const model = defineModel<LinkValue | null>()
const { t } = useI18n()
const { all, bySlug } = useCollections()

// The picker's controls are not the form field around it. Without this, Nuxt UI gives them that field's id, so the
// field's `<label for>` points at the "Open in a new tab" switch, and the switch (Reka UI) takes its aria-label from
// the first label for its id: the field's. `bind: false` unbinds the field's label and keeps its context from the
// picker's controls, so each gets an id and a name of its own.
useFormField(undefined, { bind: false })

const kinds = computed(() => props.field.allow ?? ['entry', 'url'])
const tabs = computed(() => kinds.value.map(value => ({ label: value === 'entry' ? t('app.fields.link.entry') : t('app.fields.link.url'), value })))

/** Collections whose entries have an address: those with one of their own (a website's pages), and those with item pages. */
const linkable = computed(() => all.filter(collection => collection.linkable || collection.itemPages))
const collectionOptions = computed(() => linkable.value.map(collection => ({ label: collection.labels.plural, value: collection.slug })))

const open = ref(false)
const kind = ref<'entry' | 'url'>('entry')
const collection = ref(linkable.value[0]?.slug ?? '')
const entryId = ref<string | undefined>()
const anchor = ref('')
const url = ref('')
const newTab = ref(false)
const error = ref<string>()

// Fill the editor state from the current value whenever the popover opens.
watch(open, (isOpen) => {
  if (!isOpen) return
  const value = model.value
  kind.value = value?.kind ?? (kinds.value[0] as 'entry' | 'url' | undefined) ?? 'entry'
  collection.value = value?.kind === 'entry' ? value.collection : linkable.value[0]?.slug ?? ''
  entryId.value = value?.kind === 'entry' ? value.id : undefined
  anchor.value = value?.kind === 'entry' ? value.anchor ?? '' : ''
  url.value = value?.kind === 'url' ? value.url : ''
  newTab.value = value?.newTab ?? false
  error.value = undefined
})

/** An entry's title and address for the picker: the collection's title and slug fields. */
function describe(slug: string, entry: Entry): { title: string, slug: string } {
  const config = bySlug.get(slug)
  const title = config?.titleField ? entry.data[config.titleField] : null
  const own = config?.slugField ? entry.data[config.slugField] : null
  return { title: typeof title === 'string' && title ? title : t('common.untitled'), slug: typeof own === 'string' ? own : '' }
}

// Entry titles by `<collection>:<id>`, shared by every link field so a form full of links loads each title once.
const titles = useState<Record<string, { title: string, slug: string }>>('field-link-entries', () => ({}))

function remember(slug: string, entries: readonly Entry[]) {
  titles.value = { ...titles.value, ...Object.fromEntries(entries.map(entry => [`${slug}:${entry.id}`, describe(slug, entry)])) }
}

// Entry options of the chosen kind: searched on the server while the popover is open.
const search = ref('')
const debouncedSearch = refDebounced(search, 250)
const entries = ref<Entry[]>([])
watch([open, collection, debouncedSearch], async ([isOpen, slug, term]) => {
  if (!isOpen) return
  try {
    const titleField = bySlug.get(slug)?.titleField
    const result = await $fetch<Paginated<Entry>>(`/api/collections/${encodeURIComponent(slug)}`, {
      query: { perPage: 20, ...(titleField ? { sort: titleField } : {}), ...(term ? { search: term } : {}) }
    })
    entries.value = result.items
    remember(slug, result.items)
  } catch {
    entries.value = []
  }
})
watch(collection, () => {
  if (model.value?.kind !== 'entry' || model.value.collection !== collection.value) entryId.value = undefined
})

// The title of the linked entry, for the button label.
const missing = ref(false)
const linked = computed(() => (model.value?.kind === 'entry' ? `${model.value.collection}:${model.value.id}` : null))
watch(linked, async (key) => {
  missing.value = false
  if (!key || titles.value[key] || model.value?.kind !== 'entry') return
  const { collection: slug, id } = model.value
  try {
    remember(slug, [await $fetch<Entry>(`/api/collections/${encodeURIComponent(slug)}/${encodeURIComponent(id)}`)])
  } catch {
    // Deleted or not readable.
    missing.value = true
  }
}, { immediate: true })

const entryOptions = computed(() => {
  const items = entries.value.map(entry => ({ ...optionOf(describe(collection.value, entry)), value: entry.id }))
  const current = model.value?.kind === 'entry' && model.value.collection === collection.value ? model.value.id : null
  const known = current ? titles.value[`${collection.value}:${current}`] : undefined
  if (current && known && !items.some(item => item.value === current)) items.unshift({ ...optionOf(known), value: current })
  return items
})

function optionOf(entry: { title: string, slug: string }) {
  return { label: entry.title, description: entry.slug ? `/${entry.slug}` : undefined }
}

const label = computed(() => {
  const value = model.value
  if (!value) return t('app.fields.link.choose')
  if (value.kind === 'url') return value.url
  const title = titles.value[`${value.collection}:${value.id}`]?.title ?? (missing.value ? t('app.fields.link.missingEntry') : t('app.fields.link.entry'))
  return value.anchor ? `${title} #${value.anchor}` : title
})

function apply() {
  const candidate = kind.value === 'entry'
    ? { kind: 'entry', collection: collection.value, id: entryId.value, ...(anchor.value ? { anchor: anchor.value.replace(/^#/, '') } : {}), newTab: newTab.value }
    : { kind: 'url', url: url.value.trim(), newTab: newTab.value }
  const parsed = LinkValue.safeParse(candidate)
  if (!parsed.success) {
    error.value = kind.value === 'entry' && !entryId.value ? t('app.fields.link.chooseEntry') : parsed.error.issues[0]?.message ?? t('app.fields.link.invalid')
    return
  }
  model.value = parsed.data
  open.value = false
}
</script>

<template>
  <div class="flex items-center gap-2">
    <UPopover v-model:open="open" :content="{ align: 'start' }">
      <UButton
        color="neutral"
        variant="outline"
        :icon="model?.kind === 'url' ? 'i-lucide-globe' : 'i-lucide-file-text'"
        :label="label"
        class="min-w-0 flex-1 justify-start truncate"
      />
      <template #content>
        <div class="flex w-80 flex-col gap-3 p-3">
          <UTabs
            v-if="tabs.length > 1"
            v-model="kind"
            :items="tabs"
            :content="false"
            size="sm"
          />
          <template v-if="kind === 'entry'">
            <USelect
              v-if="collectionOptions.length > 1"
              v-model="collection"
              :items="collectionOptions"
              :aria-label="t('app.fields.link.collection')"
              class="w-full"
            />
            <USelectMenu
              v-model="entryId"
              v-model:search-term="search"
              :items="entryOptions"
              value-key="value"
              :placeholder="t('app.fields.link.searchEntries')"
              ignore-filter
              class="w-full"
            />
            <UInput v-model="anchor" :placeholder="t('app.fields.link.anchor')" class="w-full">
              <template #leading>
                <span class="text-muted">#</span>
              </template>
            </UInput>
          </template>
          <UInput
            v-else
            v-model="url"
            :placeholder="t('app.fields.link.urlPlaceholder')"
            class="w-full"
            @keydown.enter.prevent="apply"
          />
          <USwitch v-model="newTab" :label="t('app.fields.link.newTab')" />
          <p v-if="error" class="text-sm text-error">
            {{ error }}
          </p>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :label="t('common.actions.cancel')"
              @click="open = false"
            />
            <UButton :label="t('app.fields.link.apply')" @click="apply" />
          </div>
        </div>
      </template>
    </UPopover>
    <UButton
      v-if="model"
      color="neutral"
      variant="ghost"
      icon="i-lucide-x"
      :aria-label="t('app.fields.link.clear')"
      :title="t('app.fields.link.clear')"
      @click="model = null"
    />
  </div>
</template>
