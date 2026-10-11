<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { DEFAULT_THEME, ThemeTokens } from '@shadecms/shade/schema'

useSeoMeta({ title: 'Theme' })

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

const colorFields: { key: keyof ThemeTokens['colors'], label: string }[] = [
  { key: 'primary', label: 'Primary' },
  { key: 'primaryContrast', label: 'Text on primary' },
  { key: 'secondary', label: 'Secondary' },
  { key: 'accent', label: 'Accent' },
  { key: 'background', label: 'Background' },
  { key: 'surface', label: 'Surface' },
  { key: 'text', label: 'Text' },
  { key: 'muted', label: 'Muted text' },
  { key: 'border', label: 'Border' }
]

async function onSubmit(event: FormSubmitEvent<ThemeTokens>) {
  saving.value = true
  try {
    await $fetch('/api/theme', { method: 'PUT', body: event.data })
    await refresh()
    toast.add({ title: 'Theme saved', description: 'The site will rebuild.', color: 'success' })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else toast.add({ title: 'Could not save the theme', description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

/** Restores the default tokens in the form; nothing is saved until "Save". */
async function reset() {
  const ok = await confirm({
    title: 'Reset the theme to its defaults?',
    description: 'All colours, fonts and sizes go back to the defaults. Nothing is saved until you click Save.',
    confirmLabel: 'Reset'
  })
  if (ok) Object.assign(state, structuredClone(DEFAULT_THEME))
}

// TODO(04-site-publish): live preview swatch using themeToCssVariables(state).
</script>

<template>
  <UDashboardPanel id="theme" :ui="{ body: 'lg:py-12' }">
    <template #header>
      <UDashboardNavbar title="Theme">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="!readonly"
            color="neutral"
            variant="ghost"
            label="Reset to defaults"
            @click="reset"
          />
          <UButton
            v-if="!readonly"
            form="theme"
            type="submit"
            label="Save"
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
        <UPageCard title="Colours" variant="subtle">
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
                      :aria-label="`Pick ${color.label.toLowerCase()} colour`"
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

        <UPageCard title="Fonts" description="CSS font stacks. Self-hosted web fonts come later." variant="subtle">
          <UFormField label="Headings" name="fonts.heading">
            <UInput v-model="state.fonts.heading" class="w-full" />
          </UFormField>
          <UFormField label="Body" name="fonts.body">
            <UInput v-model="state.fonts.body" class="w-full" />
          </UFormField>
          <UFormField label="Monospace" name="fonts.mono">
            <UInput v-model="state.fonts.mono" class="w-full" />
          </UFormField>
        </UPageCard>

        <UPageCard title="Sizing" variant="subtle">
          <div class="grid gap-4 sm:grid-cols-2">
            <UFormField label="Base font size (px)" name="typeScale.base">
              <UInputNumber v-model="state.typeScale.base" :min="12" :max="24" />
            </UFormField>
            <UFormField label="Type scale ratio" name="typeScale.ratio">
              <UInputNumber
                v-model="state.typeScale.ratio"
                :min="1.05"
                :max="1.618"
                :step="0.005"
              />
            </UFormField>
            <UFormField label="Spacing unit (px)" name="spacingUnit">
              <UInputNumber v-model="state.spacingUnit" :min="2" :max="16" />
            </UFormField>
            <UFormField label="Corner radius (px)" name="radius">
              <UInputNumber v-model="state.radius" :min="0" :max="48" />
            </UFormField>
            <UFormField label="Container width (px)" name="containerWidth">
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
