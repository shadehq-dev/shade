<script setup lang="ts">
import type { ClientCss } from '../../shared/theme'

/**
 * The client's own CSS (decision 0018), on the Theme screen: written on the site after the theme and the blocks'
 * styles, saved on its own. Admins only (`theme.update`). The site rebuilds after saving. Every change is passed up
 * (`preview`, debounced) so the screen's preview shows it before saving (decision 14).
 */
const emit = defineEmits<{ preview: [css: string] }>()
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const readonly = computed(() => !can('theme.update'))

const { data, refresh } = await useFetch<ClientCss>('/api/theme/css', { default: () => ({ css: '' }) })
const css = ref(data.value.css)
watch(data, value => (css.value = value.css))
watchDebounced(css, value => emit('preview', value), { debounce: 300, immediate: true })
const saving = ref(false)
const error = ref<string>()

async function save() {
  saving.value = true
  error.value = undefined
  try {
    await $fetch('/api/theme/css', { method: 'PUT', body: { css: css.value } })
    await refresh()
    toast.add({ title: t('settings.theme.css.saved'), description: t('settings.siteWillRebuild'), color: 'success' })
  } catch (failure) {
    error.value = apiFormErrors(failure)[0]?.message ?? apiErrorMessage(failure)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UPageCard :title="t('settings.theme.css.title')" :description="t('settings.theme.css.description')" variant="subtle">
    <UFormField :label="t('settings.theme.css.label')" :error="error" :help="t('settings.theme.css.help')">
      <UTextarea
        v-model="css"
        :rows="10"
        :disabled="readonly"
        spellcheck="false"
        class="w-full font-mono text-xs"
      />
    </UFormField>
    <div v-if="!readonly" class="flex justify-end">
      <UButton
        type="button"
        :label="t('settings.theme.css.save')"
        :loading="saving"
        @click="save"
      />
    </div>
  </UPageCard>
</template>
