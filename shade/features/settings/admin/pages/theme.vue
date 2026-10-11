<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { DEFAULT_THEME, ThemeTokens } from '../../shared/theme'

const { t } = useI18n()

useSeoMeta({ title: () => t('settings.theme.title') })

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

const colorFields = computed<{ key: keyof ThemeTokens['colors'], label: string }[]>(() => [
  { key: 'primary', label: t('settings.theme.colors.primary') },
  { key: 'primaryContrast', label: t('settings.theme.colors.primaryContrast') },
  { key: 'secondary', label: t('settings.theme.colors.secondary') },
  { key: 'accent', label: t('settings.theme.colors.accent') },
  { key: 'background', label: t('settings.theme.colors.background') },
  { key: 'surface', label: t('settings.theme.colors.surface') },
  { key: 'text', label: t('settings.theme.colors.text') },
  { key: 'muted', label: t('settings.theme.colors.muted') },
  { key: 'border', label: t('settings.theme.colors.border') }
])

async function onSubmit(event: FormSubmitEvent<ThemeTokens>) {
  saving.value = true
  try {
    await $fetch('/api/theme', { method: 'PUT', body: event.data })
    await refresh()
    toast.add({ title: t('settings.theme.saved'), description: t('settings.siteWillRebuild'), color: 'success' })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else toast.add({ title: t('settings.theme.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

/** Restores the default tokens in the form; nothing is saved until "Save". */
async function reset() {
  const ok = await confirm({
    title: t('settings.theme.reset.title'),
    description: t('settings.theme.reset.description'),
    confirmLabel: t('settings.theme.reset.confirm')
  })
  if (ok) Object.assign(state, structuredClone(DEFAULT_THEME))
}

// TODO(04-site-publish): live preview swatch using themeToCssVariables(state).
</script>

<template>
  <UDashboardPanel id="theme" :ui="{ body: 'lg:py-12' }">
    <template #header>
      <UDashboardNavbar :title="t('settings.theme.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="!readonly"
            color="neutral"
            variant="ghost"
            :label="t('settings.theme.reset.button')"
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
      <UForm
        id="theme"
        ref="form"
        :schema="ThemeTokens"
        :state="state"
        :disabled="readonly"
        class="mx-auto flex w-full flex-col gap-6 lg:max-w-2xl"
        @submit="onSubmit"
      >
        <UPageCard :title="t('settings.theme.colors.title')" variant="subtle">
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
                      :aria-label="t('settings.theme.colors.pick', { name: color.label.toLowerCase() })"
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

        <UPageCard :title="t('settings.theme.fonts.title')" :description="t('settings.theme.fonts.description')" variant="subtle">
          <UFormField :label="t('settings.theme.fonts.heading')" name="fonts.heading">
            <UInput v-model="state.fonts.heading" class="w-full" />
          </UFormField>
          <UFormField :label="t('settings.theme.fonts.body')" name="fonts.body">
            <UInput v-model="state.fonts.body" class="w-full" />
          </UFormField>
          <UFormField :label="t('settings.theme.fonts.mono')" name="fonts.mono">
            <UInput v-model="state.fonts.mono" class="w-full" />
          </UFormField>
        </UPageCard>

        <UPageCard :title="t('settings.theme.sizing.title')" variant="subtle">
          <div class="grid gap-4 sm:grid-cols-2">
            <UFormField :label="t('settings.theme.sizing.baseFontSize')" name="typeScale.base">
              <UInputNumber v-model="state.typeScale.base" :min="12" :max="24" />
            </UFormField>
            <UFormField :label="t('settings.theme.sizing.typeScaleRatio')" name="typeScale.ratio">
              <UInputNumber
                v-model="state.typeScale.ratio"
                :min="1.05"
                :max="1.618"
                :step="0.005"
              />
            </UFormField>
            <UFormField :label="t('settings.theme.sizing.spacingUnit')" name="spacingUnit">
              <UInputNumber v-model="state.spacingUnit" :min="2" :max="16" />
            </UFormField>
            <UFormField :label="t('settings.theme.sizing.radius')" name="radius">
              <UInputNumber v-model="state.radius" :min="0" :max="48" />
            </UFormField>
            <UFormField :label="t('settings.theme.sizing.containerWidth')" name="containerWidth">
              <UInputNumber
                v-model="state.containerWidth"
                :min="640"
                :max="1920"
                :step="10"
              />
            </UFormField>
          </div>
        </UPageCard>
      </UForm>
    </template>
  </UDashboardPanel>
</template>
