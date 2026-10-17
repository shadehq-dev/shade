<script setup lang="ts">
import type { Media } from '../../shared/media'
import type { Paginated } from '../../../../platform/common'
import { ALLOWED_DOCUMENT_MIME, ALLOWED_FONT_MIME, ALLOWED_IMAGE_MIME, isImageMime } from '../../shared/media'

/**
 * Modal to choose (or upload) one image, or a document for a file field (`documents`). Clicking an item selects
 * it; "Use" emits it and closes. A selected image without alt text gets an inline alt field (a warning, not a
 * block: publishing enforces it).
 */
const props = defineProps<{ selectedId?: string | null, documents?: boolean, fonts?: boolean }>()
/** Documents and fonts are files, not images: the texts say so. */
const files = computed(() => props.documents || props.fonts)
const accept = computed(() => (props.fonts ? ALLOWED_FONT_MIME : props.documents ? ALLOWED_DOCUMENT_MIME : ALLOWED_IMAGE_MIME).join(','))

const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  select: [media: Media]
}>()

const { t } = useI18n()
const can = useCan()
const toast = useToast()
const { upload, remember } = useMedia()

const search = ref('')
const debouncedSearch = refDebounced(search, 300)
const page = ref(1)
watch(debouncedSearch, () => {
  page.value = 1
})

const data = ref<Paginated<Media>>({ items: [], total: 0, page: 1, perPage: 24 })
const loading = ref(false)

async function load() {
  loading.value = true
  try {
    data.value = await $fetch<Paginated<Media>>('/api/media', {
      query: { page: page.value, perPage: 24, mime: props.fonts ? 'font/woff2' : props.documents ? 'application/pdf' : 'image/*', ...(debouncedSearch.value ? { search: debouncedSearch.value } : {}) }
    })
    remember(data.value.items)
  } catch (error) {
    toast.add({ title: t('media.picker.loadFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    loading.value = false
  }
}

watch([open, debouncedSearch, page], () => {
  if (open.value) void load()
})

const current = ref<Media | null>(null)
const alt = ref('')
watch(open, (isOpen) => {
  if (!isOpen) return
  search.value = ''
  current.value = null
  alt.value = ''
})
watch(current, item => (alt.value = item?.alt ?? ''))

// Preselect the field's current image once the list (or the cache) has it.
watch([open, data], () => {
  if (!open.value || current.value || !props.selectedId) return
  current.value = data.value.items.find(item => item.id === props.selectedId) ?? null
})

const pending = ref<File[] | null>(null)
const uploading = ref(false)
watch(pending, async (files) => {
  if (!files?.length || uploading.value) return
  uploading.value = true
  try {
    const created = await upload(files)
    if (created.length) {
      page.value = 1
      search.value = ''
      await load()
      current.value = created.at(-1)!
    }
  } finally {
    pending.value = null
    uploading.value = false
  }
})

const savingAlt = ref(false)
async function choose() {
  let item = current.value
  if (!item) return
  if (alt.value.trim() && alt.value.trim() !== item.alt && can('media.update')) {
    savingAlt.value = true
    try {
      item = await $fetch<Media>(`/api/media/${item.id}`, { method: 'PATCH', body: { alt: alt.value.trim() } })
      remember([item])
    } catch (error) {
      toast.add({ title: t('media.picker.saveAltFailed'), description: apiErrorMessage(error), color: 'error' })
      return
    } finally {
      savingAlt.value = false
    }
  }
  emit('select', item)
  open.value = false
}
</script>

<template>
  <UModal v-model:open="open" :title="files ? t('media.picker.titleFile') : t('media.picker.title')" :ui="{ content: 'max-w-4xl' }">
    <template #body>
      <div class="flex flex-col gap-4">
        <div class="flex flex-wrap items-center gap-2">
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('media.searchPlaceholder')"
            :aria-label="t('media.searchPlaceholder')"
            class="min-w-0 flex-1"
          />
          <UFileUpload
            v-if="can('media.upload')"
            v-model="pending"
            multiple
            :accept="accept"
            :disabled="uploading"
            :dropzone="false"
            :interactive="false"
          >
            <template #default="{ open: openFileDialog }">
              <UButton
                color="neutral"
                variant="outline"
                icon="i-lucide-upload"
                :loading="uploading"
                :label="t('media.picker.upload')"
                @click="openFileDialog()"
              />
            </template>
          </UFileUpload>
        </div>

        <div class="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">
          <button
            v-for="item in data.items"
            :key="item.id"
            type="button"
            class="relative aspect-square overflow-hidden rounded-md ring ring-default hover:ring-primary"
            :class="{ 'ring-2 ring-primary': item.id === current?.id }"
            :aria-pressed="item.id === current?.id"
            :aria-label="item.filename"
            @click="current = item"
            @dblclick="current = item; choose()"
          >
            <span v-if="!isImageMime(item.mime)" class="flex size-full flex-col items-center justify-center gap-1 p-2 text-center">
              <UIcon name="i-lucide-file-text" class="size-8 text-muted" />
              <span class="line-clamp-2 text-xs break-all">{{ item.filename }}</span>
            </span>
            <img
              v-else
              :src="thumbnailUrl(item)"
              :alt="item.alt"
              loading="lazy"
              class="size-full object-cover"
            >
            <UBadge
              v-if="!item.alt && isImageMime(item.mime)"
              color="warning"
              variant="solid"
              size="sm"
              :label="t('media.noAlt')"
              class="absolute top-1 left-1"
            />
          </button>
        </div>
        <UEmpty
          v-if="!loading && !data.items.length"
          icon="i-lucide-images"
          :description="search ? t(files ? 'media.picker.noFileMatches' : 'media.picker.noMatches') : t(files ? 'media.picker.emptyFiles' : 'media.picker.empty')"
        />
        <div v-if="data.total > data.perPage" class="flex justify-end">
          <UPagination v-model:page="page" :items-per-page="data.perPage" :total="data.total" />
        </div>

        <UFormField
          v-if="current && !current.alt && isImageMime(current.mime)"
          :label="t('media.altText')"
          :help="t('media.picker.altHelp', { name: current.filename })"
        >
          <UInput
            v-model="alt"
            :maxlength="300"
            :placeholder="t('media.picker.altPlaceholder')"
            class="w-full"
            :disabled="!can('media.update')"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <span class="truncate text-sm text-muted">{{ current?.filename ?? t('media.picker.nothingSelected') }}</span>
        <UButton
          :label="files ? t('media.picker.useFile') : t('media.picker.useImage')"
          :disabled="!current"
          :loading="savingAlt"
          @click="choose"
        />
      </div>
    </template>
  </UModal>
</template>
