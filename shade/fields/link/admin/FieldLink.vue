<script setup lang="ts">
import type { FieldOf } from '../../../features/entries/shared/fields'
import { LinkValue } from '../../../features/entries/shared/values'
import type { PageSummary } from '../../../features/pages/shared/pages'
import type { Paginated } from '../../../platform/common'

/**
 * Link picker in a popover.
 * - Tabs "Page" / "URL" (only those in `field.allow`, default both).
 * - Page: searchable select over `GET /api/pages?search=` (title + slug), optional anchor.
 * - URL: validated with the LinkValue schema (http(s), /, #, mailto:, tel:).
 * - "Open in new tab" toggle. A clear button sets `null`.
 */
const props = defineProps<{ field: FieldOf<'link'>, path?: string }>()
const model = defineModel<LinkValue | null>()
const { t } = useI18n()

const kinds = computed(() => props.field.allow ?? ['page', 'url'])
const tabs = computed(() => kinds.value.map(value => ({ label: value === 'page' ? t('app.fields.link.page') : t('app.fields.link.url'), value })))

const open = ref(false)
const kind = ref<'page' | 'url'>('page')
const pageId = ref<string | undefined>()
const anchor = ref('')
const url = ref('')
const newTab = ref(false)
const error = ref<string>()

// Fill the editor state from the current value whenever the popover opens.
watch(open, (isOpen) => {
  if (!isOpen) return
  const value = model.value
  kind.value = value?.kind ?? (kinds.value[0] as 'page' | 'url' | undefined) ?? 'page'
  pageId.value = value?.kind === 'page' ? value.pageId : undefined
  anchor.value = value?.kind === 'page' ? value.anchor ?? '' : ''
  url.value = value?.kind === 'url' ? value.url : ''
  newTab.value = value?.newTab ?? false
  error.value = undefined
})

// Page titles by id, shared by every link field so a form full of links loads each title once.
const pageTitles = useState<Record<string, { title: string, slug: string }>>('field-link-pages', () => ({}))

function remember(items: readonly { id: string, title: string, slug: string }[]) {
  pageTitles.value = { ...pageTitles.value, ...Object.fromEntries(items.map(page => [page.id, { title: page.title || t('common.untitled'), slug: page.slug }])) }
}

// Page options: searched on the server while the popover is open.
const search = ref('')
const debouncedSearch = refDebounced(search, 250)
const pages = ref<PageSummary[]>([])
watch([open, debouncedSearch], async ([isOpen, term]) => {
  if (!isOpen) return
  try {
    const result = await $fetch<Paginated<PageSummary>>('/api/pages', {
      query: { perPage: 20, sort: 'title', order: 'asc', ...(term ? { search: term } : {}) }
    })
    pages.value = result.items
    remember(result.items)
  } catch {
    pages.value = []
  }
})

// The title of the linked page, for the button label.
const missing = ref(false)
const linkedPageId = computed(() => (model.value?.kind === 'page' ? model.value.pageId : null))
watch(linkedPageId, async (id) => {
  missing.value = false
  if (!id || pageTitles.value[id]) return
  try {
    remember([await $fetch<{ id: string, title: string, slug: string }>(`/api/pages/${encodeURIComponent(id)}`)])
  } catch {
    // Deleted or not readable.
    missing.value = true
  }
}, { immediate: true })

const pageOptions = computed(() => {
  const items = pages.value.map(page => ({ label: page.title || t('common.untitled'), description: `/${page.slug}`, value: page.id }))
  const linked = linkedPageId.value ? pageTitles.value[linkedPageId.value] : undefined
  if (linked && linkedPageId.value && !items.some(item => item.value === linkedPageId.value)) {
    items.unshift({ label: linked.title, description: `/${linked.slug}`, value: linkedPageId.value })
  }
  return items
})

const label = computed(() => {
  const value = model.value
  if (!value) return t('app.fields.link.choose')
  if (value.kind === 'url') return value.url
  const title = pageTitles.value[value.pageId]?.title ?? (missing.value ? t('app.fields.link.missingPage') : t('app.fields.link.page'))
  return value.anchor ? `${title} #${value.anchor}` : title
})

function apply() {
  const candidate = kind.value === 'page'
    ? { kind: 'page', pageId: pageId.value, ...(anchor.value ? { anchor: anchor.value.replace(/^#/, '') } : {}), newTab: newTab.value }
    : { kind: 'url', url: url.value.trim(), newTab: newTab.value }
  const parsed = LinkValue.safeParse(candidate)
  if (!parsed.success) {
    error.value = kind.value === 'page' && !pageId.value ? t('app.fields.link.choosePage') : parsed.error.issues[0]?.message ?? t('app.fields.link.invalid')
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
          <template v-if="kind === 'page'">
            <USelectMenu
              v-model="pageId"
              v-model:search-term="search"
              :items="pageOptions"
              value-key="value"
              :placeholder="t('app.fields.link.searchPages')"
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
      @click="model = null"
    />
  </div>
</template>
