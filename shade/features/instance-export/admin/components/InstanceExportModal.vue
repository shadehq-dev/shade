<script setup lang="ts">
import type { InstanceExportFactors } from '../../shared'

/**
 * Exporting the instance (decision 0003 point 11): a warning that the file is not encrypted and holds personal data, then
 * signing in again with the password and a two-factor code or a passkey. The confirmation gives a ticket for five
 * minutes, and a form post with it makes the browser save the `.tar` as it streams. An admin with neither second factor
 * is sent to their account page before anything is asked.
 */
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const toast = useToast()
const passkeys = usePasskeyAssertion()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const factors = ref<InstanceExportFactors | null>(null)
const loadError = ref<string | null>(null)
const method = ref<'code' | 'passkey'>('code')
const password = ref('')
const code = ref('')
const busy = ref(false)

onMounted(async () => {
  try {
    factors.value = await $fetch<InstanceExportFactors>('/api/instance/export/factors')
    method.value = factors.value.twoFactor ? 'code' : 'passkey'
  } catch (error) {
    loadError.value = apiErrorMessage(error)
  }
})

const hasSecondFactor = computed(() => !!factors.value && (factors.value.twoFactor || factors.value.passkey))
const ready = computed(() => hasSecondFactor.value && !!password.value && (method.value === 'passkey' || !!code.value.trim()))

/** The second factor: the code typed, or a passkey assertion for a fresh challenge. */
async function secondFactor(): Promise<{ code: string } | { passkey: Record<string, unknown> } | null> {
  if (method.value === 'code') return { code: code.value.trim() }
  const options = await $fetch<Parameters<typeof passkeys.assert>[0]>('/api/instance/export/options', { method: 'POST' })
  const assertion = await passkeys.assert(options)
  if (!assertion) {
    toast.add({ title: t('instanceExport.passkeyFailed'), color: 'error' })
    return null
  }
  return { passkey: assertion }
}

/** A form post the browser answers with a file to save: the export streams to disk instead of into memory. */
function saveWith(ticket: string) {
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = '/api/instance/export'
  form.hidden = true
  const field = document.createElement('input')
  field.type = 'hidden'
  field.name = 'ticket'
  field.value = ticket
  form.append(field)
  document.body.append(form)
  form.submit()
  form.remove()
}

async function start() {
  busy.value = true
  try {
    const factor = await secondFactor()
    if (!factor) return
    const { ticket } = await $fetch<{ ticket: string }>('/api/instance/export/confirm', {
      method: 'POST',
      body: { password: password.value, ...factor }
    })
    saveWith(ticket)
    toast.add({ title: t('instanceExport.started'), description: t('instanceExport.startedHelp'), color: 'success' })
    open.value = false
  } catch (error) {
    toast.add({ title: t('instanceExport.failed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    password.value = ''
    code.value = ''
    busy.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="t('instanceExport.modalTitle')"
    :dismissible="!busy"
    :close="!busy"
  >
    <template #body>
      <div class="flex flex-col gap-4 text-sm" data-testid="instance-export-modal">
        <p>
          {{ t('instanceExport.what') }}
        </p>
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-shield-alert"
          :description="t('instanceExport.personalData')"
          data-testid="instance-export-personal-data"
        />
        <p class="text-muted">
          {{ t('instanceExport.seen') }}
        </p>

        <p v-if="!factors && !loadError" class="text-muted">
          {{ t('instanceExport.loading') }}
        </p>
        <UAlert
          v-if="loadError"
          color="error"
          variant="subtle"
          :description="loadError"
        />
        <UAlert
          v-if="factors && !factors.email"
          color="error"
          variant="subtle"
          icon="i-lucide-mail"
          :description="t('instanceExport.needsEmail')"
          data-testid="instance-export-email-first"
        >
          <template #actions>
            <UButton
              to="/email"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('instanceExport.emailPage')"
            />
          </template>
        </UAlert>
        <UAlert
          v-if="factors?.email && !hasSecondFactor"
          color="error"
          variant="subtle"
          icon="i-lucide-key-round"
          :description="t('instanceExport.needsSecondFactor')"
          data-testid="instance-export-needs-second-factor"
        >
          <template #actions>
            <UButton
              to="/account"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('instanceExport.accountPage')"
            />
          </template>
        </UAlert>

        <section v-if="factors?.email && hasSecondFactor" class="flex flex-col gap-2">
          <h3 class="font-medium text-highlighted">
            {{ t('instanceExport.reauthenticate') }}
          </h3>
          <UFormField :label="t('instanceExport.password')" name="password">
            <UInput
              v-model="password"
              type="password"
              autocomplete="current-password"
              class="w-full"
              data-testid="instance-export-password"
            />
          </UFormField>
          <UFormField v-if="method === 'code'" :label="t('instanceExport.code')" name="code">
            <UInput
              v-model="code"
              autocomplete="one-time-code"
              class="w-full"
              data-testid="instance-export-code"
            />
          </UFormField>
          <p v-else class="text-muted">
            {{ t('instanceExport.passkey') }}
          </p>
          <UButton
            v-if="factors.twoFactor && factors.passkey"
            color="neutral"
            variant="link"
            class="self-start px-0"
            :label="method === 'code' ? t('instanceExport.usePasskey') : t('instanceExport.useCode')"
            @click="method = method === 'code' ? 'passkey' : 'code'"
          />
        </section>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('common.actions.cancel')"
          :disabled="busy"
          @click="open = false"
        />
        <UButton
          v-if="!factors || factors.email"
          icon="i-lucide-download"
          :label="t('instanceExport.confirm')"
          :loading="busy"
          :disabled="!ready"
          data-testid="instance-export-confirm"
          @click="start"
        />
      </div>
    </template>
  </UModal>
</template>
