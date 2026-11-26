<script setup lang="ts">
import type { FeatureInfo } from '../../shared/features'

/**
 * Settings card: which optional core features are on (decision 0004 point 20.5). Every feature is on until an admin switches
 * it off; switching off asks first (what stops, and that the data stays), each switch saves at once
 * (PUT /api/settings/features/:name, audited) and the admin hides the screens of a feature that is off. Admins only
 * (`features.manage`). A feature SHADE paused after repeated failures (point 6) shows why, with a Resume button that asks
 * first (POST /api/settings/features/:name/resume, audited).
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const featureSwitch = useFeatureSwitch()

const { data, refresh } = await useFetch<FeatureInfo[]>('/api/settings/features', { default: () => [] })
const saving = ref<string | null>(null)

async function resume(feature: FeatureInfo) {
  const title = t(`settings.features.items.${feature.name}.title`)
  const sure = await confirm({
    title: t('settings.features.resumeTitle', { feature: title }),
    description: t('settings.features.resumeDescription'),
    confirmLabel: t('settings.features.resume')
  })
  if (!sure) return
  saving.value = feature.name
  try {
    data.value = await $fetch<FeatureInfo[]>(`/api/settings/features/${feature.name}/resume`, { method: 'POST' })
    toast.add({ title: t('settings.features.resumed', { feature: title }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('settings.features.resumeFailed'), description: apiErrorMessage(error), color: 'error' })
    await refresh()
  } finally {
    saving.value = null
  }
}

const reasonsOf = (feature: FeatureInfo) => feature.pausedReason
  .map(problem => t(`settings.features.reasons.${problem.kind}`, { schedule: 'schedule' in problem ? problem.schedule : '', count: 'count' in problem ? problem.count : 0 }))
  .join('; ')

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
    featureSwitch.set(data.value.filter(each => each.state === 'off').map(each => each.name))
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
      <div
        v-for="feature in data"
        :key="feature.name"
        class="flex flex-col gap-2"
      >
        <USwitch
          :model-value="feature.enabled"
          :label="t(`settings.features.items.${feature.name}.title`)"
          :description="t(`settings.features.items.${feature.name}.description`)"
          :loading="saving === feature.name"
          :disabled="!!saving"
          :data-testid="`feature-switch-${feature.name}`"
          @update:model-value="value => toggle(feature, !!value)"
        />
        <UAlert
          v-if="feature.state === 'paused'"
          color="warning"
          variant="subtle"
          icon="i-lucide-circle-pause"
          role="alert"
          :title="t('settings.features.pausedTitle', { feature: t(`settings.features.items.${feature.name}.title`) })"
          :description="`${t('settings.features.pausedSince', { when: formatDate(feature.pausedAt ?? '') })} ${t('settings.features.reasonsLabel')}: ${reasonsOf(feature)}.`"
          :data-testid="`feature-paused-${feature.name}`"
        >
          <template #actions>
            <UButton
              :label="t('settings.features.resume')"
              icon="i-lucide-play"
              color="warning"
              size="sm"
              :disabled="!!saving"
              :data-testid="`feature-resume-${feature.name}`"
              @click="resume(feature)"
            />
          </template>
        </UAlert>
      </div>
    </div>
  </UPageCard>
</template>
