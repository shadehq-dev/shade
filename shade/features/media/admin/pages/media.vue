<script setup lang="ts">
import type { Media } from '../../shared/media'
import type { Paginated } from '../../../../platform/common'
import { ALLOWED_IMAGE_MIME } from '../../shared/media'

useSeoMeta({ title: 'Media' })

const can = useCan()
const { upload: uploadFiles, remember, forget } = useMedia()

const search = ref('')
const debouncedSearch = refDebounced(search, 300)
const type = ref<'all' | 'image/*' | 'image/gif'>('all')
const missingAlt = ref(false)
const page = ref(1)
watch([debouncedSearch, type, missingAlt], () => {
  page.value = 1
})

const { data, status, refresh } = await useFetch<Paginated<Media>>('/api/media', {
  query: computed(() => ({
    page: page.value,
    perPage: 48,
    ...(debouncedSearch.value ? { search: debouncedSearch.value } : {}),
    ...(type.value !== 'all' ? { mime: type.value } : {}),
    ...(missingAlt.value ? { missingAlt: 'true' } : {})
  })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 48 })
})
watch(data, value => remember(value.items))

const typeFilter = [
  { label: 'All types', value: 'all' },
  { label: 'Images', value: 'image/*' },
  { label: 'GIFs', value: 'image/gif' }
]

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

function onUpdated(media: Media) {
  selected.value = media
  remember([media])
  data.value = { ...data.value, items: data.value.items.map(item => (item.id === media.id ? media : item)) }
}

async function onDeleted(id: string) {
  selected.value = null
  forget(id)
  await refresh()
}
</script>

<template>
  <UDashboardPanel id="media">
    <template #header>
      <UDashboardNavbar title="Media">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <span class="text-sm text-muted">{{ data.total }} {{ data.total === 1 ? 'item' : 'items' }}</span>
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <template #left>
          <UInput
            v-model="search"
            icon="i-lucide-search"
            placeholder="Search filename or alt text…"
            class="-ms-1 max-w-sm"
          />
          <USelect
            v-model="type"
            :items="typeFilter"
            value-key="value"
            class="min-w-32"
          />
          <UCheckbox v-model="missingAlt" label="Missing alt text" />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <UFileUpload
        v-if="can('media.upload')"
        v-model="pending"
        multiple
        :accept="ALLOWED_IMAGE_MIME.join(',')"
        :disabled="uploading"
        :icon="uploading ? 'i-lucide-loader-circle' : 'i-lucide-upload'"
        :label="uploading ? 'Uploading…' : 'Drop images here or click to choose'"
        description="JPEG, PNG, WebP, AVIF or GIF · up to 20 MB each · location data is removed"
        layout="list"
        class="min-h-28 w-full"
      />

      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        <button
          v-for="item in data.items"
          :key="item.id"
          type="button"
          class="group relative aspect-square overflow-hidden rounded-md bg-elevated ring ring-default hover:ring-primary focus-visible:ring-2 focus-visible:ring-primary"
          :aria-label="`${item.filename}${item.alt ? '' : ', no alt text'}`"
          @click="selected = item"
        >
          <img
            :src="thumbnailUrl(item)"
            :alt="item.alt"
            loading="lazy"
            class="size-full object-cover"
            :style="item.focal ? { objectPosition: `${item.focal.x * 100}% ${item.focal.y * 100}%` } : undefined"
          >
          <UBadge
            v-if="!item.alt"
            color="warning"
            variant="solid"
            size="sm"
            label="No alt"
            class="absolute top-2 left-2"
          />
          <span class="absolute inset-x-0 bottom-0 truncate bg-black/60 px-2 py-1 text-left text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            {{ item.filename }}
          </span>
        </button>
      </div>

      <UEmpty
        v-if="status !== 'pending' && !data.items.length"
        icon="i-lucide-images"
        :title="filtered ? 'Nothing matches' : 'No media yet'"
        :description="filtered ? 'Try another search or clear the filters.' : 'Upload images to use them in pages.'"
      />

      <div v-if="data.total > data.perPage" class="flex justify-end">
        <UPagination v-model:page="page" :items-per-page="data.perPage" :total="data.total" />
      </div>

      <MediaDetailSlideover
        v-model:open="detailOpen"
        :media="selected"
        @updated="onUpdated"
        @deleted="onDeleted"
      />
    </template>
  </UDashboardPanel>
</template>
