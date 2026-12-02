<script setup lang="ts">
import type { ModuleInfo } from '../../shared/module-switches'

/**
 * Settings card: which optional core modules are on (decision 0003 point 20.5). Every module is on until an admin switches
 * it off; switching off asks first (what stops, and that the data stays), each switch saves at once
 * (PUT /api/settings/features/:name, audited) and the admin hides the screens of a module that is off. Admins only
 * (`features.manage`). A module SHADE paused after repeated failures (point 6) shows why, with a Resume button that asks
 * first (POST /api/settings/features/:name/resume, audited).
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const moduleSwitch = useModuleSwitch()

const { data, refresh } = await useFetch<ModuleInfo[]>('/api/settings/features', { default: () => [] })
const saving = ref<string | null>(null)

async function resume(item: ModuleInfo) {
  const title = t(`settings.modules.items.${item.name}.title`)
  const sure = await confirm({
    title: t('settings.modules.resumeTitle', { module: title }),
    description: t('settings.modules.resumeDescription'),
    confirmLabel: t('settings.modules.resume')
  })
  if (!sure) return
  saving.value = item.name
  try {
    data.value = await $fetch<ModuleInfo[]>(`/api/settings/features/${item.name}/resume`, { method: 'POST' })
    toast.add({ title: t('settings.modules.resumed', { module: title }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('settings.modules.resumeFailed'), description: apiErrorMessage(error), color: 'error' })
    await refresh()
  } finally {
    saving.value = null
  }
}

const reasonsOf = (item: ModuleInfo) => item.pausedReason
  .map(problem => t(`settings.modules.reasons.${problem.kind}`, { schedule: 'schedule' in problem ? problem.schedule : '', count: 'count' in problem ? problem.count : 0 }))
  .join('; ')

async function toggle(item: ModuleInfo, on: boolean) {
  const title = t(`settings.modules.items.${item.name}.title`)
  if (!on) {
    const sure = await confirm({
      title: t('settings.modules.confirmTitle', { module: title }),
      description: `${t(`settings.modules.items.${item.name}.stops`)} ${t('settings.modules.dataKept')}`,
      confirmLabel: t('settings.modules.switchOff'),
      danger: true
    })
    if (!sure) {
      await refresh()
      return
    }
  }
  saving.value = item.name
  try {
    data.value = await $fetch<ModuleInfo[]>(`/api/settings/features/${item.name}`, { method: 'PUT', body: { enabled: on } })
    // The sidebar and the screens of the module follow at once.
    moduleSwitch.set(data.value.filter(each => each.state === 'off').map(each => each.name))
    toast.add({ title: t(on ? 'settings.modules.switchedOn' : 'settings.modules.switchedOff', { module: title }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('settings.modules.saveFailed'), description: apiErrorMessage(error), color: 'error' })
    await refresh()
  } finally {
    saving.value = null
  }
}
</script>

<template>
  <UPageCard
    :title="t('settings.modules.title')"
    :description="t('settings.modules.description')"
    variant="subtle"
    data-testid="module-switches"
  >
    <div class="flex flex-col gap-4">
      <div
        v-for="item in data"
        :key="item.name"
        class="flex flex-col gap-2"
      >
        <USwitch
          :model-value="item.enabled"
          :label="t(`settings.modules.items.${item.name}.title`)"
          :description="t(`settings.modules.items.${item.name}.description`)"
          :loading="saving === item.name"
          :disabled="!!saving"
          :data-testid="`module-switch-${item.name}`"
          @update:model-value="value => toggle(item, !!value)"
        />
        <UAlert
          v-if="item.state === 'paused'"
          color="warning"
          variant="subtle"
          icon="i-lucide-circle-pause"
          role="alert"
          :title="t('settings.modules.pausedTitle', { module: t(`settings.modules.items.${item.name}.title`) })"
          :description="`${t('settings.modules.pausedSince', { when: formatDate(item.pausedAt ?? '') })} ${t('settings.modules.reasonsLabel')}: ${reasonsOf(item)}.`"
          :data-testid="`module-paused-${item.name}`"
        >
          <template #actions>
            <UButton
              :label="t('settings.modules.resume')"
              icon="i-lucide-play"
              color="warning"
              size="sm"
              :disabled="!!saving"
              :data-testid="`module-resume-${item.name}`"
              @click="resume(item)"
            />
          </template>
        </UAlert>
      </div>
    </div>
  </UPageCard>
</template>
