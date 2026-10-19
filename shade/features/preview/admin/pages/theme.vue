<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { DEFAULT_THEME, ThemeTokens, ClientCss } from '../../../settings/shared'
import type { Media } from '../../../media/shared'
import { PreviewToAdminMessage, type PreviewLink } from '../../shared'

/**
 * The theme as a full-page editor (decisions 0008, 0018): the tokens on the left, the site's home page on the
 * right in its /preview, following every change before it is saved (the bridge's `theme` and `css` messages).
 * Saving stores the tokens and rebuilds the site. For those who may change the theme (`theme.update`, admins): the
 * route refuses others, like the sidebar hides it; the read-only state is only a fallback.
 */
definePageMeta({ can: 'theme.update' })

const { t } = useI18n()

useSeoMeta({ title: () => t('preview.theme.title') })

const can = useCan()
const readonly = computed(() => !can('theme.update'))

const toast = useToast()
const confirm = useConfirm()
const form = useTemplateRef('form')
const saving = ref(false)

const { data: saved, refresh } = await useFetch<ThemeTokens>('/api/theme', { default: () => structuredClone(DEFAULT_THEME) })
const state = reactive<ThemeTokens>(structuredClone(toRaw(saved.value)))
watch(saved, value => Object.assign(state, structuredClone(toRaw(value))))
const dirty = computed(() => JSON.stringify(state) !== JSON.stringify(saved.value))
useUnsavedGuard(dirty)

const colorFields = computed<{ key: keyof ThemeTokens['colors'], label: string }[]>(() => [
  { key: 'primary', label: t('preview.theme.colors.primary') },
  { key: 'primaryContrast', label: t('preview.theme.colors.primaryContrast') },
  { key: 'secondary', label: t('preview.theme.colors.secondary') },
  { key: 'accent', label: t('preview.theme.colors.accent') },
  { key: 'background', label: t('preview.theme.colors.background') },
  { key: 'surface', label: t('preview.theme.colors.surface') },
  { key: 'text', label: t('preview.theme.colors.text') },
  { key: 'muted', label: t('preview.theme.colors.muted') },
  { key: 'border', label: t('preview.theme.colors.border') }
])

async function onSubmit(event: FormSubmitEvent<ThemeTokens>) {
  saving.value = true
  try {
    await $fetch('/api/theme', { method: 'PUT', body: event.data })
    await refresh()
    toast.add({ title: t('preview.theme.saved'), description: t('settings.siteWillRebuild'), color: 'success' })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else toast.add({ title: t('preview.theme.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

/** Restores the default tokens in the form; nothing is saved until "Save". */
async function reset() {
  const ok = await confirm({
    title: t('preview.theme.reset.title'),
    description: t('preview.theme.reset.description'),
    confirmLabel: t('preview.theme.reset.confirm'),
    danger: true
  })
  if (ok) Object.assign(state, structuredClone(DEFAULT_THEME))
}

// ─── live preview ────────────────────────────────────────────────────────────────────────────────

const preview = useTemplateRef('preview')
const link = ref<PreviewLink | null>(null)
const previewError = ref<string | null>(null)
const siteOrigin = computed(() => (link.value ? new URL(link.value.url).origin : ''))

onMounted(async () => {
  try {
    link.value = await $fetch<PreviewLink>('/api/theme/preview', { method: 'POST' })
  } catch (error) {
    previewError.value = apiErrorMessage(error)
  }
})

// ─── web fonts ───────────────────────────────────────────────────────────────────────────────────
/** The fonts' files, by media id: their names and addresses (for the list and the preview). */
const fontFiles = ref<Record<string, Media>>({})
watch(() => state.webFonts.map(font => font.mediaId), async (ids) => {
  for (const id of ids.filter(id => !fontFiles.value[id])) {
    const media = await $fetch<Media>(`/api/media/${id}` as string).catch(() => null)
    if (media) fontFiles.value = { ...fontFiles.value, [id]: media }
  }
}, { immediate: true })
const fontPickerOpen = ref(false)
function addFont(media: Media) {
  fontFiles.value = { ...fontFiles.value, [media.id]: media }
  // A family name from the file name to start with: "Inter-Variable.woff2" → "Inter Variable".
  const family = media.filename.replace(/\.woff2$/i, '').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Web font'
  state.webFonts.push({ family, mediaId: media.id, weight: 'variable', style: 'normal' })
}
const weightItems = computed(() => (['variable', 'normal', 'bold'] as const).map(value => ({ label: t(`preview.theme.webFonts.weights.${value}`), value })))
const styleItems = computed(() => (['normal', 'italic'] as const).map(value => ({ label: t(`preview.theme.webFonts.styles.${value}`), value })))

/** Sends the tokens as they are in the form; invalid ones (half-typed colours) wait until they are valid. */
function sendTheme() {
  const parsed = ThemeTokens.safeParse(toRaw(state))
  if (!parsed.success) return
  const fontFaces = parsed.data.webFonts.flatMap(font => (fontFiles.value[font.mediaId] ? [{ family: font.family, url: fontFiles.value[font.mediaId]!.url, weight: font.weight, style: font.style }] : []))
  preview.value?.send({ type: 'theme', theme: parsed.data, fontFaces })
}

/** The custom CSS as typed (decision 14): previewed before saving; CSS that could not be saved is not sent. */
const clientCss = ref<string | null>(null)
function sendCss() {
  if (clientCss.value === null) return
  const parsed = ClientCss.safeParse({ css: clientCss.value })
  if (parsed.success) preview.value?.send({ type: 'css', css: parsed.data.css })
}
function previewCss(css: string) {
  clientCss.value = css
  sendCss()
}
watchDebounced(() => JSON.stringify(state), sendTheme, { debounce: 150 })

// The preview says it is ready after each (re)load: send it the unsaved tokens.
useEventListener(window, 'message', (event: MessageEvent) => {
  if (!siteOrigin.value || event.origin !== siteOrigin.value || event.source !== preview.value?.frame()) return
  const message = PreviewToAdminMessage.safeParse(event.data)
  if (message.success && message.data.type === 'ready') {
    sendTheme()
    sendCss()
  }
})
</script>

<template>
  <UDashboardPanel id="theme" :ui="{ body: 'p-0 sm:p-0' }">
    <template #header>
      <UDashboardNavbar :title="t('preview.theme.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="!readonly"
            color="neutral"
            variant="ghost"
            :label="t('preview.theme.reset.button')"
            @click="reset"
          />
          <UButton
            v-if="!readonly"
            form="theme"
            type="submit"
            :label="t('common.actions.save')"
            :disabled="!dirty"
            :loading="saving"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex h-full min-h-0">
        <UForm
          id="theme"
          ref="form"
          :validate-on="['input', 'change']"
          :schema="ThemeTokens"
          :state="state"
          :disabled="readonly"
          class="flex w-full shrink-0 flex-col gap-6 overflow-y-auto p-4 sm:p-6 lg:w-[30rem] lg:border-e lg:border-default"
          @submit="onSubmit"
        >
          <!-- The live preview is beside the form from lg; narrower, there is no room for it. -->
          <UAlert
            class="shrink-0 lg:hidden"
            color="neutral"
            variant="subtle"
            icon="i-lucide-monitor"
            :description="t('preview.theme.narrow')"
          />
          <UPageCard :title="t('preview.theme.colors.title')" variant="subtle">
            <div class="grid gap-4 sm:grid-cols-3">
              <UFormField
                v-for="color in colorFields"
                :key="color.key"
                :label="color.label"
                :name="`colors.${color.key}`"
              >
                <UInput v-model="state.colors[color.key]" class="w-full font-mono">
                  <template #leading>
                    <UPopover :disabled="readonly">
                      <button
                        type="button"
                        class="block size-4 rounded-sm ring ring-default"
                        :style="{ background: state.colors[color.key] }"
                        :aria-label="t('preview.theme.colors.pick', { name: color.label.toLowerCase() })"
                      />
                      <template #content>
                        <UColorPicker v-model="state.colors[color.key]" format="hex" class="p-2" />
                      </template>
                    </UPopover>
                  </template>
                </UInput>
              </UFormField>
            </div>
          </UPageCard>

          <UPageCard :title="t('preview.theme.fonts.title')" :description="t('preview.theme.fonts.description')" variant="subtle">
            <UFormField :label="t('preview.theme.fonts.heading')" name="fonts.heading">
              <UInput v-model="state.fonts.heading" class="w-full" />
            </UFormField>
            <UFormField :label="t('preview.theme.fonts.body')" name="fonts.body">
              <UInput v-model="state.fonts.body" class="w-full" />
            </UFormField>
            <UFormField :label="t('preview.theme.fonts.mono')" name="fonts.mono">
              <UInput v-model="state.fonts.mono" class="w-full" />
            </UFormField>
          </UPageCard>

          <UPageCard
            :title="t('preview.theme.webFonts.title')"
            :description="t('preview.theme.webFonts.description')"
            variant="subtle"
            data-testid="web-fonts"
          >
            <div v-for="(font, index) in state.webFonts" :key="font.mediaId + index" class="flex flex-wrap items-end gap-2">
              <UFormField :label="t('preview.theme.webFonts.family')" :name="`webFonts.${index}.family`" class="min-w-48 flex-1">
                <UInput v-model="font.family" class="w-full" />
              </UFormField>
              <UFormField :label="t('preview.theme.webFonts.weight')">
                <USelect
                  v-model="font.weight"
                  :items="weightItems"
                  value-key="value"
                  class="w-36"
                />
              </UFormField>
              <UFormField :label="t('preview.theme.webFonts.style')">
                <USelect
                  v-model="font.style"
                  :items="styleItems"
                  value-key="value"
                  class="w-28"
                />
              </UFormField>
              <span class="pb-2 text-xs text-muted">{{ fontFiles[font.mediaId]?.filename }}</span>
              <UButton
                icon="i-lucide-x"
                color="neutral"
                variant="ghost"
                :aria-label="t('preview.theme.webFonts.remove', { family: font.family })"
                @click="state.webFonts.splice(index, 1)"
              />
            </div>
            <UButton
              v-if="state.webFonts.length < 12"
              :label="t('preview.theme.webFonts.add')"
              icon="i-lucide-type"
              color="neutral"
              variant="outline"
              class="self-start"
              @click="fontPickerOpen = true"
            />
            <MediaPicker v-model:open="fontPickerOpen" fonts @select="addFont" />
          </UPageCard>

          <UPageCard :title="t('preview.theme.sizing.title')" variant="subtle">
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField :label="t('preview.theme.sizing.baseFontSize')" name="typeScale.base">
                <UInputNumber v-model="state.typeScale.base" :min="12" :max="24" />
              </UFormField>
              <UFormField :label="t('preview.theme.sizing.typeScaleRatio')" name="typeScale.ratio">
                <UInputNumber
                  v-model="state.typeScale.ratio"
                  :min="1.05"
                  :max="1.618"
                  :step="0.005"
                />
              </UFormField>
              <UFormField :label="t('preview.theme.sizing.spacingUnit')" name="spacingUnit">
                <UInputNumber v-model="state.spacingUnit" :min="2" :max="16" />
              </UFormField>
              <UFormField :label="t('preview.theme.sizing.radius')" name="radius">
                <UInputNumber v-model="state.radius" :min="0" :max="48" />
              </UFormField>
              <UFormField :label="t('preview.theme.sizing.containerWidth')" name="containerWidth">
                <UInputNumber
                  v-model="state.containerWidth"
                  :min="640"
                  :max="1920"
                  :step="10"
                />
              </UFormField>
            </div>
          </UPageCard>

          <!-- Saved on its own: the client's CSS on top of the theme (decision 0018). -->
          <ClientCssCard @preview="previewCss" />
        </UForm>
        <div class="hidden min-w-0 flex-1 lg:block" data-testid="theme-preview">
          <UEmpty
            v-if="previewError"
            icon="i-lucide-eye-off"
            :title="t('preview.theme.preview.unavailable')"
            :description="previewError"
            class="h-full"
          />
          <VisualPreview
            v-else
            ref="preview"
            :src="link?.url ?? null"
            :site-origin="siteOrigin"
          />
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
