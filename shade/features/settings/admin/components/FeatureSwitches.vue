<script setup lang="ts">
import type { FeatureInfo } from '../../shared/features'

/**
 * Settings card: which optional core features are on (decision 0032 point 5). Every feature is on until an admin switches
 * it off; switching off asks first (what stops, and that the data stays), each switch saves at once
 * (PUT /api/settings/features/:name, audited) and the admin hides the screens of a feature that is off. Admins only
 * (`features.manage`).
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const pluginSwitch = usePluginSwitch()

const { data, refresh } = await useFetch<FeatureInfo[]>('/api/settings/features', { default: () => [] })
const saving = ref<string | null>(null)

async function toggle(feature: FeatureInfo, on: boolean) {
  const title = t(`settings.features.items.${feature.name}.title`)
  if (!on) {
    const sure = await confirm({
      title: t('settings.features.confirmTitle', { feature: title }),
      description: `${t(`settings.features.items.${feature.name}.stops`)} ${t('settings.features.dataKept')}`,
      confirmLabel: t('settings.features.switchOff'),
      danger: true
    })
    if (!sure) {
      await refresh()
      return
    }
  }
  saving.value = feature.name
  try {
    data.value = await $fetch<FeatureInfo[]>(`/api/settings/features/${feature.name}`, { method: 'PUT', body: { enabled: on } })
    // The sidebar and the screens of the feature follow at once.
    await pluginSwitch.reload()
    toast.add({ title: t(on ? 'settings.features.switchedOn' : 'settings.features.switchedOff', { feature: title }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('settings.features.saveFailed'), description: apiErrorMessage(error), color: 'error' })
    await refresh()
  } finally {
    saving.value = null
  }
}
</script>

<template>
  <UPageCard
    :title="t('settings.features.title')"
    :description="t('settings.features.description')"
    variant="subtle"
    data-testid="feature-switches"
  >
    <div class="flex flex-col gap-4">
      <USwitch
        v-for="feature in data"
        :key="feature.name"
        :model-value="feature.enabled"
        :label="t(`settings.features.items.${feature.name}.title`)"
        :description="t(`settings.features.items.${feature.name}.description`)"
        :loading="saving === feature.name"
        :disabled="!!saving"
        :data-testid="`feature-switch-${feature.name}`"
        @update:model-value="value => toggle(feature, !!value)"
      />
    </div>
  </UPageCard>
</template>
