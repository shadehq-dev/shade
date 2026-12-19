<script setup lang="ts">
import type { AlertRulesView } from '../../shared/errors.ts'

/**
 * Settings card: which security alert rules are on (decision 0018). Every rule is on until an admin switches it off;
 * each switch saves at once (PATCH /api/errors/alert-rules, audited). Shown to admins only (`errors.read`); switching
 * needs `errors.manage`, and a rule switched off is emailed to every active admin.
 */
const { t, locale } = useI18n()
/** A rule's text in the admin's language (the rules bring their own, plan F2c). */
const inLanguage = (text: { en: string, nl: string }) => locale.value === 'nl' ? text.nl : text.en
const can = useCan()
const toast = useToast()
const readonly = computed(() => !can('errors.manage'))

const { data, refresh } = await useFetch<AlertRulesView>('/api/errors/alert-rules', { default: () => ({ rules: [], emailConfigured: true }) })
const saving = ref<string | null>(null)

async function toggle(rule: string, on: boolean) {
  saving.value = rule
  try {
    data.value = await $fetch<AlertRulesView>('/api/errors/alert-rules', { method: 'PATCH', body: { rules: { [rule]: on } } })
    toast.add({ title: t('errors.alerts.settings.saved'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('errors.alerts.settings.saveFailed'), description: apiErrorMessage(error), color: 'error' })
    await refresh()
  } finally {
    saving.value = null
  }
}
</script>

<template>
  <UPageCard :title="t('errors.alerts.settings.title')" :description="t('errors.alerts.settings.description')" variant="subtle">
    <div class="flex flex-col gap-4">
      <UAlert
        v-if="!data.emailConfigured"
        color="warning"
        variant="subtle"
        icon="i-lucide-mail-warning"
        :title="t('errors.alerts.settings.noEmail')"
      />
      <USwitch
        v-for="item in data.rules"
        :key="item.rule"
        :model-value="item.on"
        :label="inLanguage(item.title)"
        :description="inLanguage(item.help)"
        :disabled="readonly"
        :loading="saving === item.rule"
        @update:model-value="value => toggle(item.rule, !!value)"
      />
    </div>
  </UPageCard>
</template>
