<script setup lang="ts">
/**
 * Settings card: maintenance mode (decision 0004 point 14). Switching it on closes the instance to visitors, tokens and every
 * team member but admins until it is switched off; it asks first, with an optional message of at most 200 characters
 * (plain text) that visitors and the team get. While it is on, the message can be changed. Each change saves at once
 * (PUT /api/maintenance, audited). Admins only (`maintenance.manage`). With `SHADE_MAINTENANCE=true` the switch is
 * the environment's: the card says so and offers none.
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const maintenance = useMaintenance()
await maintenance.load()

const state = computed(() => maintenance.state.value)
const message = ref(state.value?.message ?? '')
watch(() => state.value?.message, (value) => {
  message.value = value ?? ''
})
const saving = ref(false)
const tooLong = computed(() => message.value.length > 200)

async function save(on: boolean, success: string) {
  saving.value = true
  try {
    await maintenance.set(on, message.value.trim() || null)
    toast.add({ title: t(success), color: 'success' })
  } catch (error) {
    toast.add({ title: t('settings.maintenance.saveFailed'), description: apiErrorMessage(error), color: 'error' })
    await maintenance.load()
  } finally {
    saving.value = false
  }
}

async function switchOn() {
  const sure = await confirm({
    title: t('settings.maintenance.confirmTitle'),
    description: t('settings.maintenance.confirmDescription'),
    confirmLabel: t('settings.maintenance.switchOn'),
    danger: true
  })
  if (sure) await save(true, 'settings.maintenance.switchedOn')
}
</script>

<template>
  <UPageCard
    :title="t('settings.maintenance.title')"
    :description="t('settings.maintenance.description')"
    variant="subtle"
    data-testid="maintenance-switch"
  >
    <div class="flex flex-col gap-4">
      <UAlert
        v-if="state?.forced"
        color="warning"
        variant="subtle"
        icon="i-lucide-construction"
        :title="t('settings.maintenance.forced')"
      />
      <p v-else-if="state?.on" class="text-sm" data-testid="maintenance-state">
        {{ t('settings.maintenance.onSince', { when: formatDate(state.since ?? ''), who: state.by ?? '' }) }}
      </p>
      <UFormField
        v-if="!state?.forced"
        :label="t('settings.maintenance.messageLabel')"
        :help="t('settings.maintenance.messageHelp')"
        :error="tooLong ? t('settings.maintenance.messageTooLong') : undefined"
        name="maintenance-message"
      >
        <UInput
          v-model="message"
          :maxlength="200"
          class="w-full"
          data-testid="maintenance-message-input"
        />
      </UFormField>
      <div v-if="!state?.forced" class="flex flex-wrap gap-2">
        <template v-if="state?.on">
          <UButton
            :label="t('settings.maintenance.saveMessage')"
            color="neutral"
            variant="outline"
            :disabled="saving || tooLong || (message.trim() || null) === state.message"
            data-testid="maintenance-save-message"
            @click="save(true, 'settings.maintenance.messageSaved')"
          />
          <UButton
            :label="t('settings.maintenance.switchOff')"
            icon="i-lucide-power"
            :loading="saving"
            data-testid="maintenance-off"
            @click="save(false, 'settings.maintenance.switchedOff')"
          />
        </template>
        <UButton
          v-else
          :label="t('settings.maintenance.switchOn')"
          icon="i-lucide-construction"
          color="warning"
          :loading="saving"
          :disabled="tooLong"
          data-testid="maintenance-on"
          @click="switchOn"
        />
      </div>
    </div>
  </UPageCard>
</template>
