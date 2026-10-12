<script setup lang="ts">
import { BRIDGE_PROTOCOL_VERSION } from '../../../publishing/shared/bridge'
import type { PreviewLink } from '../../../publishing/shared/public'

/**
 * The layout's live preview (decision 0008): beside the header or footer editor, the home page in the site's
 * preview, with the unsaved navigation or footer swapped in as it is edited (bridge message `layout`, rendered by the
 * site's `POST /preview/layout`). The rest of the page is the published home page. Without a home page or the
 * site's preview server, it says so.
 */
const props = defineProps<{
  /** Which layout is edited. */
  slug: 'navigation' | 'footer'
  /** The editor's unsaved data. */
  data: Record<string, unknown>
  /** The language being edited (null: the default). */
  language: string | null
}>()

const { t } = useI18n()
const src = ref<string | null>(null)
const siteOrigin = ref('')
const unavailable = ref<string | null>(null)
const preview = useTemplateRef('preview')
let renew: ReturnType<typeof setTimeout> | undefined

async function load() {
  unavailable.value = null
  try {
    const pages = await $fetch<{ items: { id: string, slug: string }[] }>('/api/pages', { query: { perPage: 100 } })
    const home = pages.items.find(page => page.slug === '')
    if (!home) {
      unavailable.value = t('layout.preview.noHome')
      return
    }
    const link = await $fetch<PreviewLink>(`/api/pages/${home.id}/preview`, { method: 'POST', body: props.language ? { locale: props.language } : {} })
    siteOrigin.value = new URL(link.url).origin
    src.value = link.url
    // A minute before the link's token expires, the preview gets a new one (as in the page editor).
    clearTimeout(renew)
    renew = setTimeout(() => void load(), Math.max(new Date(link.expiresAt).getTime() - Date.now() - 60_000, 10_000))
  } catch (error) {
    unavailable.value = apiErrorMessage(error)
  }
}

/** Sends the unsaved layout to the preview; JSON round trip because postMessage can't clone Vue proxies. */
function send() {
  const frame = preview.value?.frame()
  if (!frame || !siteOrigin.value) return
  frame.postMessage(JSON.parse(JSON.stringify({ source: 'shade', v: BRIDGE_PROTOCOL_VERSION, type: 'layout', [props.slug]: props.data })), siteOrigin.value)
}

let timer: ReturnType<typeof setTimeout> | undefined
watch(() => props.data, () => {
  clearTimeout(timer)
  timer = setTimeout(send, 300)
}, { deep: true })
watch(() => props.language, () => void load())

/** The preview says it is ready (after loading or reloading): show the unsaved layout at once. */
function onMessage(event: MessageEvent) {
  if (event.origin !== siteOrigin.value || event.source !== preview.value?.frame()) return
  if ((event.data as { type?: string } | null)?.type === 'ready') send()
}
onMounted(() => {
  window.addEventListener('message', onMessage)
  void load()
})
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  clearTimeout(renew)
  clearTimeout(timer)
})
</script>

<template>
  <UDashboardPanel
    id="layout-preview"
    :default-size="35"
    :min-size="25"
    :max-size="55"
    resizable
    class="hidden lg:flex"
  >
    <template #header>
      <UDashboardNavbar :title="t('layout.preview.title')" />
    </template>
    <template #body>
      <UEmpty
        v-if="unavailable"
        icon="i-lucide-eye-off"
        :title="t('layout.preview.unavailable')"
        :description="unavailable"
        class="h-full"
      />
      <VisualPreview
        v-else
        ref="preview"
        :src="src"
        :site-origin="siteOrigin"
      />
    </template>
  </UDashboardPanel>
</template>
