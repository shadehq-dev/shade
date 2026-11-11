<script setup lang="ts">
import { isImageMime, type Media } from '../../shared/media'

/**
 * A media item's preview, the same in the library's grid and list, the picker and the details (UI review 5d): an image
 * on a checkerboard (so transparency shows); a video's own frame, with a player in the details; a font's sample line;
 * any other file an icon for its kind. A video loads only its metadata and first frame; a font is one small file.
 */
const props = defineProps<{ media: Media, mode: 'tile' | 'row' | 'detail' }>()
const { t } = useI18n()

const kind = computed(() => {
  const mime = props.media.mime
  if (isImageMime(mime)) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('font/')) return 'font'
  return 'file'
})
const icon = computed(() => {
  const mime = props.media.mime
  if (mime === 'application/pdf') return 'i-lucide-file-text'
  if (mime.startsWith('audio/')) return 'i-lucide-file-audio'
  if (mime === 'text/vtt') return 'i-lucide-captions'
  return 'i-lucide-file'
})

/** A font's own family, loaded from the file; null while loading or when the browser can't read it. */
const fontFamily = ref<string | null>(null)
watch(() => props.media.url, async () => {
  if (kind.value !== 'font' || !import.meta.client) return
  const family = `shade-media-${props.media.id}`
  try {
    const face = await new FontFace(family, `url(${JSON.stringify(props.media.url)})`).load()
    document.fonts.add(face)
    fontFamily.value = family
  } catch {
    fontFamily.value = null
  }
}, { immediate: true })

const sizes = { tile: 'size-full', row: 'size-10 shrink-0', detail: 'w-full max-h-80' } as const
</script>

<template>
  <span :class="[sizes[mode], 'relative flex items-center justify-center overflow-hidden rounded']" data-testid="media-thumb">
    <img
      v-if="kind === 'image'"
      :src="thumbnailUrl(media, mode === 'detail' ? 640 : 320)"
      :alt="media.alt"
      loading="lazy"
      class="bg-transparency size-full object-contain"
      :class="mode === 'tile' ? 'p-2' : ''"
    >
    <template v-else-if="kind === 'video'">
      <video
        :src="mode === 'detail' ? media.url : `${media.url}#t=0.1`"
        :controls="mode === 'detail'"
        preload="metadata"
        muted
        playsinline
        class="size-full bg-black object-contain"
        :aria-label="mode === 'detail' ? media.filename : undefined"
        :aria-hidden="mode === 'detail' ? undefined : 'true'"
      />
      <UIcon v-if="mode === 'tile'" name="i-lucide-circle-play" class="pointer-events-none absolute size-8 text-white drop-shadow" />
    </template>
    <span
      v-else-if="kind === 'font' && fontFamily"
      class="truncate text-highlighted"
      :class="mode === 'row' ? 'text-base' : mode === 'tile' ? 'text-5xl' : 'p-4 text-4xl'"
      :style="{ fontFamily }"
      :aria-label="t('media.preview.font', { name: media.filename })"
    >{{ mode === 'detail' ? t('media.preview.fontSample') : 'Aa' }}</span>
    <UIcon
      v-else
      :name="kind === 'font' ? 'i-lucide-type' : icon"
      :class="mode === 'row' ? 'size-8' : 'size-10'"
      class="text-muted"
    />
  </span>
</template>
