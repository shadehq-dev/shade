<script setup lang="ts">
import type { BackupDownloadFactors, DownloadableBackup } from '../../shared/backups'

/**
 * Downloading one backup (decision 0003 point 10): what the file is (encrypted; the key is not in the admin), then signing in
 * again with the password and a two-factor code or a passkey. The confirmation gives a ticket for five minutes, and a
 * form post with it makes the browser save the `.tar` as it streams. Without email set up, the dialog says so and
 * links to the Email screen (every admin is emailed about a download); an admin with neither second factor is sent to
 * their account page before anything is asked.
 */
const props = defineProps<{ backup: DownloadableBackup }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const toast = useToast()
const passkeys = usePasskeyAssertion()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const factors = ref<BackupDownloadFactors | null>(null)
const loadError = ref<string | null>(null)
const method = ref<'code' | 'passkey'>('code')
const password = ref('')
const code = ref('')
const busy = ref(false)

onMounted(async () => {
  try {
    factors.value = await $fetch<BackupDownloadFactors>('/api/backups/download/factors')
    method.value = factors.value.twoFactor ? 'code' : 'passkey'
  } catch (error) {
    loadError.value = apiErrorMessage(error)
  }
})

const hasSecondFactor = computed(() => !!factors.value && (factors.value.twoFactor || factors.value.passkey))
const ready = computed(() => hasSecondFactor.value && !!password.value && (method.value === 'passkey' || !!code.value.trim()))
const size = computed(() => `${(props.backup.bytes / 1_048_576).toFixed(1)} MB`)

/** The second factor: the code typed, or a passkey assertion for a fresh challenge. */
async function secondFactor(): Promise<{ code: string } | { passkey: Record<string, unknown> } | null> {
  if (method.value === 'code') return { code: code.value.trim() }
  const options = await $fetch<Parameters<typeof passkeys.assert>[0]>('/api/backups/download/options', { method: 'POST' })
  const assertion = await passkeys.assert(options)
  if (!assertion) {
    toast.add({ title: t('backups.download.passkeyFailed'), color: 'error' })
    return null
  }
  return { passkey: assertion }
}

/** A form post the browser answers with a file to save: the download streams to disk instead of into memory. */
function saveWith(ticket: string) {
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = `/api/backups/${encodeURIComponent(props.backup.id)}/download`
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

async function download() {
  busy.value = true
  try {
    const factor = await secondFactor()
    if (!factor) return
    const { ticket } = await $fetch<{ ticket: string }>(`/api/backups/${encodeURIComponent(props.backup.id)}/download/confirm`, {
      method: 'POST',
      body: { password: password.value, ...factor }
    })
    saveWith(ticket)
    toast.add({ title: t('backups.download.started'), description: t('backups.download.startedHelp'), color: 'success' })
    open.value = false
  } catch (error) {
    toast.add({ title: t('backups.download.failed'), description: apiErrorMessage(error), color: 'error' })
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
    :title="t('backups.download.modalTitle')"
    :dismissible="!busy"
    :close="!busy"
  >
    <template #body>
      <div class="flex flex-col gap-4 text-sm" data-testid="backup-download">
        <p>
          {{ t('backups.download.what', { id: backup.id, date: formatDate(backup.createdAt), size }) }}
        </p>
        <UAlert
          color="info"
          variant="subtle"
          icon="i-lucide-key-round"
          :description="t('backups.download.keyNote')"
          data-testid="backup-download-key-note"
        />
        <p class="text-muted">
          {{ t('backups.download.seen') }}
        </p>

        <p v-if="!factors && !loadError" class="text-muted">
          {{ t('backups.download.loading') }}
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
          :description="t('backups.download.needsEmail')"
          data-testid="backup-download-email-first"
        >
          <template #actions>
            <UButton
              to="/email"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('backups.download.emailPage')"
            />
          </template>
        </UAlert>
        <UAlert
          v-if="factors?.email && !hasSecondFactor"
          color="error"
          variant="subtle"
          icon="i-lucide-key-round"
          :description="t('backups.download.needsSecondFactor')"
          data-testid="backup-download-needs-second-factor"
        >
          <template #actions>
            <UButton
              to="/account"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('backups.download.accountPage')"
            />
          </template>
        </UAlert>

        <section v-if="factors?.email && hasSecondFactor" class="flex flex-col gap-2">
          <h3 class="font-medium text-highlighted">
            {{ t('backups.download.reauthenticate') }}
          </h3>
          <UFormField :label="t('backups.download.password')" name="password">
            <UInput
              v-model="password"
              type="password"
              autocomplete="current-password"
              class="w-full"
              data-testid="backup-download-password"
            />
          </UFormField>
          <UFormField v-if="method === 'code'" :label="t('backups.download.code')" name="code">
            <UInput
              v-model="code"
              autocomplete="one-time-code"
              class="w-full"
              data-testid="backup-download-code"
            />
          </UFormField>
          <p v-else class="text-muted">
            {{ t('backups.download.passkey') }}
          </p>
          <UButton
            v-if="factors.twoFactor && factors.passkey"
            color="neutral"
            variant="link"
            class="self-start px-0"
            :label="method === 'code' ? t('backups.download.usePasskey') : t('backups.download.useCode')"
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
          :label="t('backups.download.confirm')"
          :loading="busy"
          :disabled="!ready"
          data-testid="backup-download-confirm"
          @click="download"
        />
      </div>
    </template>
  </UModal>
</template>
