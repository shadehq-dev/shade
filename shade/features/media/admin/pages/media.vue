<script setup lang="ts">
import type { Media } from '../../shared/media'
import type { MediaTileSize, MediaView } from '../utils/media-library'
import type { Paginated } from '../../../../kernel/common'
import { ALLOWED_UPLOAD_MIME, isImageMime, uploadAccept } from '../../shared/media'
import { MEDIA_TILE_SIZES, MEDIA_VIEWS, readMediaPreference, writeMediaPreference } from '../utils/media-library'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'media.read' })

const { t } = useI18n()

useSeoMeta({ title: () => t('media.title') })

const can = useCan()
const { upload: uploadFiles, remember, forget } = useMedia()

const search = ref('')
const debouncedSearch = refDebounced(search, 300)
const type = ref<'all' | 'image/*' | 'image/gif' | 'image/svg+xml' | 'application/pdf' | 'font/woff2' | 'video/*' | 'audio/*' | 'text/vtt'>('all')
const missingAlt = ref(false)
const sort = ref<'-createdAt' | 'createdAt' | 'filename' | '-filename' | '-size' | 'size'>('-createdAt')
// Grid or list, and the grid's tile size, remembered in this browser.
const view = ref<MediaView>('grid')
const tileSize = ref<MediaTileSize>('medium')
onMounted(() => {
  view.value = readMediaPreference('shade-media-view', MEDIA_VIEWS, 'grid')
  tileSize.value = readMediaPreference('shade-media-tile-size', MEDIA_TILE_SIZES, 'medium')
})
watch(view, value => writeMediaPreference('shade-media-view', value))
watch(tileSize, value => writeMediaPreference('shade-media-tile-size', value))
/** Columns per screen width for each tile size; medium is the grid as it always was. */
const tileGrid: Record<MediaTileSize, string> = {
  small: 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8',
  medium: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6',
  large: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
}
const tileSizeIcons: Record<MediaTileSize, string> = { small: 'i-lucide-grid-3x3', medium: 'i-lucide-grid-2x2', large: 'i-lucide-square' }
const page = ref(1)
watch([debouncedSearch, type, missingAlt, sort], () => {
  page.value = 1
})

const { data, status, error, refresh } = await useFetch<Paginated<Media>>('/api/media', {
  query: computed(() => ({
    page: page.value,
    perPage: 48,
    ...(debouncedSearch.value ? { search: debouncedSearch.value } : {}),
    ...(type.value !== 'all' ? { mime: type.value } : {}),
    ...(missingAlt.value ? { missingAlt: 'true' } : {}),
    sort: sort.value
  })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 48 })
})
watch(data, value => remember(value.items))

const typeFilter = computed(() => [
  { label: t('media.library.types.all'), value: 'all' },
  { label: t('media.library.types.images'), value: 'image/*' },
  { label: t('media.library.types.gifs'), value: 'image/gif' },
  { label: t('media.library.types.svgs'), value: 'image/svg+xml' },
  { label: t('media.library.types.documents'), value: 'application/pdf' },
  { label: t('media.library.types.fonts'), value: 'font/woff2' },
  { label: t('media.library.types.videos'), value: 'video/*' },
  { label: t('media.library.types.audio'), value: 'audio/*' },
  { label: t('media.library.types.captions'), value: 'text/vtt' }
])

const sortItems = computed(() => (['-createdAt', 'createdAt', 'filename', '-filename', '-size', 'size'] as const).map(value => ({ label: t(`media.library.sort.${value}`), value })))
const fileSize = (bytes: number) => new Intl.NumberFormat(undefined, { style: 'unit', unit: bytes >= 1_048_576 ? 'megabyte' : 'kilobyte', maximumFractionDigits: 1 }).format(bytes / (bytes >= 1_048_576 ? 1_048_576 : 1024))

const filtered = computed(() => !!debouncedSearch.value || type.value !== 'all' || missingAlt.value)

/** Files dropped on the dropzone, uploaded immediately. */
const pending = ref<File[] | null>(null)
const uploading = ref(false)

async function upload(files: File[] | null | undefined) {
  if (!files?.length || uploading.value) return
  uploading.value = true
  try {
    const created = await uploadFiles(files)
    if (created.length) {
      page.value = 1
      await refresh()
    }
  } finally {
    pending.value = null
    uploading.value = false
  }
}

watch(pending, files => upload(files))

const selected = ref<Media | null>(null)
const detailOpen = computed({
  get: () => !!selected.value,
  set: (open: boolean) => {
    if (!open) selected.value = null
  }
})

/**
 * A save, crop or replacement came back: the list shows the new version, and so does the panel while it still shows
 * this item. An answer that arrives after the panel was closed (or another item opened) leaves the panel as it is.
 */
function onUpdated(media: Media) {
  if (selected.value?.id === media.id) selected.value = media
  remember([media])
  data.value = { ...data.value, items: data.value.items.map(item => (item.id === media.id ? media : item)) }
}

async function onDeleted(id: string) {
  selected.value = null
  forget(id)
  await refresh()
}
/** A file's kind for the list: PDF, the font format (WOFF2), MP4, WEBM, MP3 or WebVTT; the same word in every language. */
const FILE_KIND_NAMES: Record<string, string> = { 'application/pdf': 'PDF', 'audio/mpeg': 'MP3', 'text/vtt': 'WebVTT' }
const fileKind = (mime: string) => FILE_KIND_NAMES[mime] ?? (mime.split('/')[1] ?? mime).toUpperCase()
</script>

<template>
  <UDashboardPanel id="media">
    <template #header>
      <UDashboardNavbar :title="t('media.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <span class="text-sm text-muted">{{ t('media.library.count', data.total) }}</span>
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <template #left>
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('media.searchPlaceholder')"
            :aria-label="t('media.searchPlaceholder')"
            class="-ms-1 max-w-sm"
          />
          <USelect
            v-model="type"
            :items="typeFilter"
            value-key="value"
            :aria-label="t('media.detail.type')"
            class="min-w-32"
          />
          <UCheckbox v-model="missingAlt" :label="t('media.library.missingAlt')" />
        </template>
        <template #right>
          <USelect
            v-model="sort"
            :items="sortItems"
            value-key="value"
            :aria-label="t('media.library.sortLabel')"
            class="min-w-44"
          />
          <UFieldGroup v-if="view === 'grid'" role="group" :aria-label="t('media.library.tileSize.label')">
            <UButton
              v-for="size in MEDIA_TILE_SIZES"
              :key="size"
              :icon="tileSizeIcons[size]"
              :color="tileSize === size ? 'primary' : 'neutral'"
              variant="subtle"
              :aria-label="t(`media.library.tileSize.${size}`)"
              :title="t(`media.library.tileSize.${size}`)"
              :aria-pressed="tileSize === size"
              @click="tileSize = size"
            />
          </UFieldGroup>
          <UFieldGroup>
            <UButton
              icon="i-lucide-layout-grid"
              :color="view === 'grid' ? 'primary' : 'neutral'"
              variant="subtle"
              :aria-label="t('media.library.gridView')"
              :title="t('media.library.gridView')"
              :aria-pressed="view === 'grid'"
              @click="view = 'grid'"
            />
            <UButton
              icon="i-lucide-list"
              :color="view === 'list' ? 'primary' : 'neutral'"
              variant="subtle"
              :aria-label="t('media.library.listView')"
              :title="t('media.library.listView')"
              :aria-pressed="view === 'list'"
              @click="view = 'list'"
            />
          </UFieldGroup>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <UFileUpload
        v-if="can('media.upload')"
        v-model="pending"
        multiple
        :accept="uploadAccept(ALLOWED_UPLOAD_MIME)"
        :disabled="uploading"
        :icon="uploading ? 'i-lucide-loader-circle' : 'i-lucide-upload'"
        :label="uploading ? t('media.library.uploading') : t('media.library.dropzone')"
        :description="t('media.library.dropzoneDescription')"
        layout="list"
        class="min-h-28 w-full"
      />

      <ListError v-if="error" :error="error" @retry="refresh()" />
      <!-- No bordered box around an empty list: the empty state below says it. -->
      <ul v-else-if="view === 'list' && data.items.length" class="flex flex-col divide-y divide-default rounded-md border border-default" data-testid="media-list">
        <li v-for="item in data.items" :key="item.id">
          <button type="button" class="flex w-full items-center gap-3 p-2 text-left text-sm hover:bg-elevated" @click="selected = item">
            <img
              v-if="isImageMime(item.mime)"
              :src="thumbnailUrl(item)"
              :alt="item.alt"
              loading="lazy"
              class="bg-transparency size-10 shrink-0 rounded object-contain"
            >
            <UIcon v-else name="i-lucide-file-text" class="size-10 shrink-0 text-muted" />
            <span class="flex-1 truncate font-medium">{{ item.filename }}</span>
            <UBadge
              v-if="!item.alt && isImageMime(item.mime)"
              color="warning"
              variant="subtle"
              size="sm"
              :label="t('media.noAlt')"
            />
            <span class="hidden w-24 shrink-0 text-right text-muted sm:block">{{ isImageMime(item.mime) ? `${item.width} × ${item.height}` : fileKind(item.mime) }}</span>
            <span class="hidden w-20 shrink-0 text-right text-muted sm:block">{{ fileSize(item.size) }}</span>
            <span class="w-28 shrink-0 text-right text-muted"><RelativeTime :value="item.createdAt" /></span>
          </button>
        </li>
      </ul>

      <div
        v-else-if="data.items.length"
        class="grid gap-3"
        :class="tileGrid[tileSize]"
        data-testid="media-grid"
      >
        <button
          v-for="item in data.items"
          :key="item.id"
          type="button"
          class="group relative aspect-square overflow-hidden rounded-md bg-elevated ring ring-default hover:ring-primary focus-visible:ring-2 focus-visible:ring-primary"
          :aria-label="item.alt || !isImageMime(item.mime) ? item.filename : t('media.library.itemLabelNoAlt', { name: item.filename })"
          @click="selected = item"
        >
          <span v-if="!isImageMime(item.mime)" class="flex size-full flex-col items-center justify-center gap-2 p-3 text-center">
            <UIcon name="i-lucide-file-text" class="size-10 text-muted" />
            <span class="line-clamp-2 text-xs break-all">{{ item.filename }}</span>
          </span>
          <img
            v-else
            :src="thumbnailUrl(item)"
            :alt="item.alt"
            loading="lazy"
            class="bg-transparency size-full object-contain p-2"
          >
          <UBadge
            v-if="!item.alt && isImageMime(item.mime)"
            color="warning"
            variant="solid"
            size="sm"
            :label="t('media.noAlt')"
            class="absolute top-2 left-2"
          />
          <span class="absolute inset-x-0 bottom-0 truncate bg-black/60 px-2 py-1 text-left text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            {{ item.filename }}
          </span>
        </button>
      </div>

      <ListEmpty
        v-else-if="status !== 'pending'"
        icon="i-lucide-images"
        :title="filtered ? t('media.library.empty.filteredTitle') : t('media.library.empty.title')"
        :description="filtered ? t('media.library.empty.filteredDescription') : t('media.library.empty.description')"
      >
        <UButton
          v-if="filtered"
          :label="t('common.list.clearFilters')"
          color="neutral"
          variant="outline"
          data-testid="media-clear-filters"
          @click="search = ''; type = 'all'; missingAlt = false"
        />
      </ListEmpty>

      <ListPager v-model:page="page" :total="data.total" :per-page="data.perPage" />

      <MediaDetailSlideover
        v-model:open="detailOpen"
        :media="selected"
        @updated="onUpdated"
        @deleted="onDeleted"
      />
    </template>
  </UDashboardPanel>
</template>
