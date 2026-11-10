<script setup lang="ts">
import type { FocalPoint } from '../../shared/media'

/**
 * Click or drag on the image to set the focal point; arrow keys move it by 1% (Shift: 10%), Escape resets it
 * to the centre (`null`). Below the image, previews show how 1:1, 16:9 and 4:5 crops keep the point visible.
 */
const props = defineProps<{
  src: string
  alt: string
  disabled?: boolean
}>()

const { t } = useI18n()

const model = defineModel<FocalPoint | null>({ default: null })

const frame = useTemplateRef('frame')
const dragging = ref(false)

const round = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000

function setFrom(event: PointerEvent) {
  const box = frame.value?.getBoundingClientRect()
  if (!box?.width || !box.height) return
  model.value = { x: round((event.clientX - box.left) / box.width), y: round((event.clientY - box.top) / box.height) }
}

function onPointerDown(event: PointerEvent) {
  if (props.disabled) return
  dragging.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  setFrom(event)
}

function onPointerMove(event: PointerEvent) {
  if (dragging.value) setFrom(event)
}

function onKeydown(event: KeyboardEvent) {
  if (props.disabled) return
  if (event.key === 'Escape') {
    model.value = null
    return
  }
  const step = event.shiftKey ? 0.1 : 0.01
  const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
  const move = moves[event.key]
  if (!move) return
  event.preventDefault()
  const current = model.value ?? { x: 0.5, y: 0.5 }
  model.value = { x: round(current.x + move[0]), y: round(current.y + move[1]) }
}

const position = computed(() => (model.value ? `${model.value.x * 100}% ${model.value.y * 100}%` : '50% 50%'))
const label = computed(() => (model.value ? t('media.focal.position', { x: Math.round(model.value.x * 100), y: Math.round(model.value.y * 100) }) : t('media.focal.centre')))
</script>

<template>
  <div class="flex flex-col gap-3">
    <div
      ref="frame"
      class="relative touch-none overflow-hidden rounded-md bg-elevated outline-none select-none focus-visible:ring-2 focus-visible:ring-primary"
      :class="disabled ? '' : 'cursor-crosshair'"
      :tabindex="disabled ? -1 : 0"
      role="slider"
      :aria-label="t('media.focal.label')"
      :aria-valuetext="label"
      :aria-disabled="disabled"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="dragging = false"
      @pointercancel="dragging = false"
      @keydown="onKeydown"
    >
      <img
        :src="src"
        :alt="alt"
        class="bg-transparency block w-full"
        draggable="false"
      >
      <span
        v-if="model"
        class="pointer-events-none absolute size-5 -translate-1/2 rounded-full border-2 border-white shadow ring-2 ring-primary"
        :style="{ left: `${model.x * 100}%`, top: `${model.y * 100}%` }"
      />
    </div>
    <div class="flex items-end gap-2">
      <div
        v-for="ratio in ['1/1', '16/9', '4/5']"
        :key="ratio"
        class="flex flex-col items-center gap-1"
      >
        <img
          :src="src"
          alt=""
          class="h-14 rounded-sm object-cover ring ring-default"
          :style="{ aspectRatio: ratio, objectPosition: position }"
        >
        <span class="text-[10px] text-muted">{{ ratio.replace('/', ':') }}</span>
      </div>
      <UButton
        v-if="model && !disabled"
        color="neutral"
        variant="ghost"
        size="xs"
        :label="t('media.focal.reset')"
        class="ms-auto"
        @click="model = null"
      />
    </div>
  </div>
</template>
