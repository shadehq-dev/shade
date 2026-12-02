<script setup lang="ts">
import { checkHealth, followRestart, type RestartPhase } from '../utils/restart.ts'

/**
 * Follows a restart the team member asked for: it polls `/health` (stopping, starting, ready) and reloads the admin by
 * itself once SHADE answers again. When it does not come back, it says so and links to the Errors page.
 */

const open = defineModel<boolean>('open', { required: true })
const { t } = useI18n()

const phase = ref<RestartPhase>('stopping')
let leaving = false
let reloading: ReturnType<typeof setTimeout> | undefined
const steps = ['stopping', 'starting', 'ready'] as const

watch(open, async (isOpen) => {
  if (!isOpen) return
  phase.value = 'stopping'
  const last = await followRestart(checkHealth, (next) => {
    phase.value = next
  }, { stopped: () => leaving || !open.value })
  if (last === 'ready') reloading = setTimeout(() => window.location.reload(), 800)
})
onBeforeUnmount(() => {
  leaving = true
  clearTimeout(reloading)
})
</script>

<template>
  <UModal
    v-model:open="open"
    :dismissible="phase === 'failed'"
    :close="phase === 'failed'"
    :title="t('common.restart.title')"
    :ui="{ content: 'sm:max-w-lg' }"
  >
    <template #body>
      <div class="flex flex-col gap-4 text-sm" data-testid="restart-progress" :data-phase="phase">
        <template v-if="phase !== 'failed'">
          <p class="text-muted">
            {{ t('common.restart.help') }}
          </p>
          <p class="sr-only" role="status">
            {{ t(`common.restart.${phase}`) }}
          </p>
          <ol class="flex flex-col gap-2">
            <li
              v-for="step in steps"
              :key="step"
              class="flex items-center gap-2"
              :class="steps.indexOf(step) > steps.indexOf(phase as typeof steps[number]) ? 'text-muted' : ''"
              :data-testid="`restart-step-${step}`"
            >
              <UIcon
                :name="step === phase ? (step === 'ready' ? 'i-lucide-check' : 'i-lucide-loader-circle') : steps.indexOf(step) < steps.indexOf(phase as typeof steps[number]) ? 'i-lucide-check' : 'i-lucide-circle'"
                :class="step === phase && step !== 'ready' ? 'animate-spin' : ''"
                aria-hidden="true"
              />
              {{ t(`common.restart.${step}`) }}
            </li>
          </ol>
        </template>
        <UAlert
          v-else
          color="error"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          role="alert"
          :title="t('common.restart.failedTitle')"
          :description="t('common.restart.failedHelp')"
          :actions="[{ label: t('common.restart.errors'), to: '/errors', variant: 'outline', color: 'neutral' }]"
          data-testid="restart-failed"
        />
      </div>
    </template>
  </UModal>
</template>
