<script setup lang="ts">
import { BRIDGE_PROTOCOL_VERSION, type AdminToPreviewMessage, type BridgePayload } from '../../../publishing/shared/bridge'

type Device = 'desktop' | 'tablet' | 'mobile'

/**
 * Center panel: the site's /preview page in an iframe, with a device-width toggle.
 *
 * TODO(05-visual-editor):
 * - `src` is a preview link from POST /api/pages/:id/preview. Tokens last 10 minutes: refresh the link
 *   before expiry (the iframe keeps working after load; only reloads need a fresh token).
 * - Listen to `message` events: accept only `event.origin === siteOrigin` and
 *   `event.source === iframe.contentWindow`, parse with `PreviewToAdminMessage`, then:
 *   ready → send select + update (unsaved content); select → editor.select; hover → editor.hover;
 *   reorder → editor.move; scroll-sync → highlight in the outline.
 * - Watch editor selection/hover/tree → `send(...)` (debounce `update` ~150 ms).
 */
const props = defineProps<{
  /** Preview URL including the token; `null` while loading. */
  src: string | null
  /** Origin of the site (from settings.siteUrl), used for postMessage targetOrigin and origin checks. */
  siteOrigin: string
}>()

const device = ref<Device>('desktop')
const iframe = useTemplateRef<HTMLIFrameElement>('iframe')

const widths: Record<Device, string> = {
  desktop: '100%',
  tablet: '768px',
  mobile: '390px'
}

const { t } = useI18n()

const devices = computed(() => [
  { value: 'desktop', icon: 'i-lucide-monitor', label: t('pages.editor.preview.devices.desktop') },
  { value: 'tablet', icon: 'i-lucide-tablet', label: t('pages.editor.preview.devices.tablet') },
  { value: 'mobile', icon: 'i-lucide-smartphone', label: t('pages.editor.preview.devices.mobile') }
] as const)

/**
 * Posts a message to the preview with an explicit target origin (never '*'). Messages are copied to plain data
 * first: editor state is reactive, and postMessage cannot clone Vue proxies.
 */
function send(message: BridgePayload<AdminToPreviewMessage>) {
  const plain = JSON.parse(JSON.stringify({ ...message, source: 'shade', v: BRIDGE_PROTOCOL_VERSION }))
  iframe.value?.contentWindow?.postMessage(plain, props.siteOrigin)
}

/** The preview's window, to check where messages come from (`event.source`). */
const frame = () => iframe.value?.contentWindow ?? null

defineExpose({ send, frame })
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="flex justify-center gap-1 border-b border-default p-2">
      <UButton
        v-for="option in devices"
        :key="option.value"
        :icon="option.icon"
        :aria-label="option.label"
        size="sm"
        :color="device === option.value ? 'primary' : 'neutral'"
        :variant="device === option.value ? 'soft' : 'ghost'"
        @click="device = option.value"
      />
    </div>
    <div class="flex flex-1 justify-center overflow-auto bg-muted p-4">
      <iframe
        v-if="src"
        ref="iframe"
        :src="src"
        :title="t('pages.editor.preview.frameTitle')"
        class="h-full rounded-md bg-white shadow-sm ring ring-default transition-[width]"
        :style="{ width: widths[device] }"
      />
      <UEmpty v-else icon="i-lucide-loader-circle" :description="t('pages.editor.preview.loading')" />
    </div>
  </div>
</template>
