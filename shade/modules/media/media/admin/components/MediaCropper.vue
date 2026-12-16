<script setup lang="ts">
import type { CropMediaInput } from '../../shared/media'

/**
 * Draw a rectangle over the image to keep that part (drag from one corner to the other), or type it in as
 * percentages. *Crop* sends it to `POST /api/media/:id/crop`; the parent replaces the item with the answer.
 */
defineProps<{ src: string, alt: string, busy?: boolean }>()
const emit = defineEmits<{ crop: [rect: CropMediaInput], cancel: [] }>()

const { t } = useI18n()

/** The rectangle in percent of the image, whole numbers. */
const rect = reactive({ x: 10, y: 10, width: 80, height: 80 })
const frame = useTemplateRef('frame')
let start: { x: number, y: number } | null = null

const clamp = (value: number) => Math.round(Math.min(100, Math.max(0, value)))
function pointOf(event: PointerEvent) {
  const box = frame.value!.getBoundingClientRect()
  return { x: clamp(((event.clientX - box.left) / box.width) * 100), y: clamp(((event.clientY - box.top) / box.height) * 100) }
}
function onPointerDown(event: PointerEvent) {
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  start = pointOf(event)
}
function onPointerMove(event: PointerEvent) {
  if (!start) return
  const point = pointOf(event)
  Object.assign(rect, { x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), width: Math.abs(point.x - start.x), height: Math.abs(point.y - start.y) })
}
function onPointerUp() {
  start = null
}

/** Keeps the typed rectangle inside the image. */
const valid = computed(() => rect.width >= 1 && rect.height >= 1 && rect.x + rect.width <= 100 && rect.y + rect.height <= 100)
function crop() {
  if (!valid.value) return
  emit('crop', { x: rect.x / 100, y: rect.y / 100, width: rect.width / 100, height: rect.height / 100 })
}
</script>

<template>
  <div class="flex flex-col gap-3" data-testid="media-cropper">
    <div
      ref="frame"
      class="relative cursor-crosshair touch-none overflow-hidden rounded-lg select-none"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
    >
      <img
        :src="src"
        :alt="alt"
        class="block w-full"
        draggable="false"
      >
      <div
        class="pointer-events-none absolute border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]"
        :style="{ left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.width}%`, height: `${rect.height}%` }"
      />
    </div>
    <div class="grid grid-cols-4 gap-2">
      <UFormField :label="t('media.crop.left')">
        <UInputNumber
          v-model="rect.x"
          :min="0"
          :max="99"
          :aria-label="t('media.crop.left')"
        />
      </UFormField>
      <UFormField :label="t('media.crop.top')">
        <UInputNumber
          v-model="rect.y"
          :min="0"
          :max="99"
          :aria-label="t('media.crop.top')"
        />
      </UFormField>
      <UFormField :label="t('media.crop.width')">
        <UInputNumber
          v-model="rect.width"
          :min="1"
          :max="100"
          :aria-label="t('media.crop.width')"
        />
      </UFormField>
      <UFormField :label="t('media.crop.height')">
        <UInputNumber
          v-model="rect.height"
          :min="1"
          :max="100"
          :aria-label="t('media.crop.height')"
        />
      </UFormField>
    </div>
    <p class="text-xs text-muted">
      {{ t('media.crop.help') }}
    </p>
    <div class="flex justify-end gap-2">
      <UButton
        :label="t('common.actions.cancel')"
        color="neutral"
        variant="ghost"
        @click="emit('cancel')"
      />
      <UButton
        :label="t('media.crop.apply')"
        icon="i-lucide-crop"
        :loading="busy"
        :disabled="!valid"
        @click="crop"
      />
    </div>
  </div>
</template>
