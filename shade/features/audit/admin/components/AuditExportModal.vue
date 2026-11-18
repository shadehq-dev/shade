<script setup lang="ts">
import type { AuditExportFactors, AuditExportFormat, AuditExportQuery, AuditExportResult } from '../../shared/audit'

/**
 * Exporting the audit log (decision 0019 point 12): the format, the days (the screen's, or the last 30) and the screen's other
 * filters, a warning that the file holds personal data, then signing in again with the password and a two-factor code
 * or a passkey. The confirmation gives a ticket for five minutes, and a form post with it makes the browser save the
 * file as it streams (decision 0019 point 12, As built point 3). The server's count and SHA-256, as audited and emailed, are then
 * asked for with the same ticket and stay on screen, so the file can be checked against them by hand. An admin with neither second factor is sent to their account page before anything is asked.
 */
const props = defineProps<{ filters: Omit<AuditExportQuery, 'from' | 'to'> & { from?: string, to?: string } }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const toast = useToast()
const passkeys = usePasskeyAssertion()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const MAX_DAYS = 366
const DAY_MS = 86_400_000
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10)
const timeOf = (day: string) => Date.parse(`${day}T00:00:00Z`)
const today = dayOf(Date.now())

// The screen's days, or the last 30 (UTC, as the screen's are).
const to = ref(props.filters.to || today)
const from = ref(props.filters.from || dayOf(timeOf(to.value) - 29 * DAY_MS))
const format = ref<AuditExportFormat>('csv')
const formats = computed(() => [
  { value: 'csv', label: t('audit.export.csv'), description: t('audit.export.csvHelp') },
  { value: 'ndjson', label: t('audit.export.ndjson'), description: t('audit.export.ndjsonHelp') }
])

const factors = ref<AuditExportFactors | null>(null)
const loadError = ref<string | null>(null)
const method = ref<'code' | 'passkey'>('code')
const password = ref('')
const code = ref('')
const busy = ref(false)
const done = ref<AuditExportResult | null>(null)

onMounted(async () => {
  try {
    factors.value = await $fetch<AuditExportFactors>('/api/audit/export/factors')
    method.value = factors.value.twoFactor ? 'code' : 'passkey'
    // No day before the oldest entry kept (decision 0019 point 12.10).
    const earliest = factors.value.earliest
    if (earliest && from.value < earliest) from.value = earliest < to.value ? earliest : to.value
  } catch (error) {
    loadError.value = apiErrorMessage(error)
  }
})

const days = computed(() => (timeOf(to.value) - timeOf(from.value)) / DAY_MS + 1)
const rangeError = computed(() => {
  if (!from.value || !to.value) return t('audit.export.daysRequired')
  if (days.value < 1) return t('audit.export.daysOrder')
  if (days.value > MAX_DAYS) return t('audit.export.daysTooMany', { count: MAX_DAYS })
  return null
})
const otherFilters = computed(() => !!(props.filters.actorId || props.filters.action || props.filters.via || props.filters.search))
const hasSecondFactor = computed(() => !!factors.value && (factors.value.twoFactor || factors.value.passkey))
const ready = computed(() => hasSecondFactor.value && !rangeError.value && !!password.value && (method.value === 'passkey' || !!code.value.trim()))

/** The second factor: the code typed, or a passkey assertion for a fresh challenge. */
async function secondFactor(): Promise<{ code: string } | { passkey: Record<string, unknown> } | null> {
  if (method.value === 'code') return { code: code.value.trim() }
  const options = await $fetch<Parameters<typeof passkeys.assert>[0]>('/api/audit/export/options', { method: 'POST' })
  const assertion = await passkeys.assert(options)
  if (!assertion) {
    toast.add({ title: t('audit.export.passkeyFailed'), color: 'error' })
    return null
  }
  return { passkey: assertion }
}

/** A form post the browser answers with a file to save: the export streams to disk instead of into memory. */
function saveWith(ticket: string) {
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = '/api/audit/export'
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

/** How often, and how many times, the dialog asks for what the export holds: it is known before the file's first byte. */
const RESULT_EVERY_MS = 1000
const RESULT_TRIES = 60

/** The export's count and SHA-256, once the server has measured the file; null when it never started. */
async function resultOf(ticket: string): Promise<AuditExportResult | null> {
  for (let tries = 0; tries < RESULT_TRIES && open.value; tries++) {
    await new Promise(resolve => setTimeout(resolve, RESULT_EVERY_MS))
    const result = await $fetch<AuditExportResult>('/api/audit/export/result', { method: 'POST', body: { ticket } }).catch(() => null)
    if (result) return result
  }
  return null
}

async function exportLog() {
  busy.value = true
  try {
    const factor = await secondFactor()
    if (!factor) return
    const query = { ...props.filters, from: from.value, to: to.value }
    const { ticket } = await $fetch<{ ticket: string }>('/api/audit/export/confirm', {
      method: 'POST',
      body: { password: password.value, ...factor, format: format.value, query }
    })
    saveWith(ticket)
    done.value = await resultOf(ticket)
    if (!done.value) toast.add({ title: t('audit.export.failed'), description: t('audit.export.noResult'), color: 'error' })
  } catch (error) {
    toast.add({ title: t('audit.export.failed'), description: apiErrorMessage(error), color: 'error' })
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
    :title="t('audit.export.title')"
    :dismissible="!busy"
    :close="!busy"
  >
    <template #body>
      <div v-if="done" class="flex flex-col gap-3 text-sm" data-testid="audit-export-done">
        <p>{{ t('audit.export.done', { count: done.entries, file: done.filename }) }}</p>
        <div class="flex flex-col gap-1">
          <span class="text-muted">{{ t('audit.export.sha256') }}</span>
          <code class="break-all rounded-lg bg-muted p-2 text-xs" data-testid="audit-export-sha256">{{ done.sha256 }}</code>
        </div>
        <p class="text-muted">
          {{ t('audit.export.doneHelp') }}
        </p>
      </div>
      <div v-else class="flex flex-col gap-4 text-sm" data-testid="audit-export">
        <URadioGroup v-model="format" :items="formats" :legend="t('audit.export.format')" />
        <div class="flex flex-wrap gap-2">
          <UFormField :label="t('audit.filters.from')" name="from">
            <UInput
              v-model="from"
              type="date"
              :min="factors?.earliest || undefined"
              :max="to || today"
              data-testid="audit-export-from"
            />
          </UFormField>
          <UFormField :label="t('audit.filters.to')" name="to">
            <UInput
              v-model="to"
              type="date"
              :min="from || undefined"
              :max="today"
              data-testid="audit-export-to"
            />
          </UFormField>
        </div>
        <p v-if="rangeError" class="text-error" role="alert">
          {{ rangeError }}
        </p>
        <p class="text-muted">
          {{ otherFilters ? t('audit.export.withFilters') : t('audit.export.allEntries') }}
        </p>
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-shield-alert"
          :description="t('audit.export.personalData')"
          data-testid="audit-export-personal-data"
        />
        <p class="text-muted">
          {{ t('audit.export.seen') }}
        </p>

        <p v-if="!factors && !loadError" class="text-muted">
          {{ t('audit.export.loading') }}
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
          :description="t('audit.export.needsEmail')"
          data-testid="audit-export-email-first"
        >
          <template #actions>
            <UButton
              to="/email"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('audit.export.emailPage')"
            />
          </template>
        </UAlert>
        <UAlert
          v-if="factors?.email && !hasSecondFactor"
          color="error"
          variant="subtle"
          icon="i-lucide-key-round"
          :description="t('audit.export.needsSecondFactor')"
          data-testid="audit-export-needs-second-factor"
        >
          <template #actions>
            <UButton
              to="/account"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('audit.export.accountPage')"
            />
          </template>
        </UAlert>

        <section v-if="factors?.email && hasSecondFactor" class="flex flex-col gap-2">
          <h3 class="font-medium text-highlighted">
            {{ t('audit.export.reauthenticate') }}
          </h3>
          <UFormField :label="t('audit.export.password')" name="password">
            <UInput
              v-model="password"
              type="password"
              autocomplete="current-password"
              class="w-full"
              data-testid="audit-export-password"
            />
          </UFormField>
          <UFormField v-if="method === 'code'" :label="t('audit.export.code')" name="code">
            <UInput
              v-model="code"
              autocomplete="one-time-code"
              class="w-full"
              data-testid="audit-export-code"
            />
          </UFormField>
          <p v-else class="text-muted">
            {{ t('audit.export.passkey') }}
          </p>
          <UButton
            v-if="factors.twoFactor && factors.passkey"
            color="neutral"
            variant="link"
            class="self-start px-0"
            :label="method === 'code' ? t('audit.export.usePasskey') : t('audit.export.useCode')"
            @click="method = method === 'code' ? 'passkey' : 'code'"
          />
        </section>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          v-if="done"
          :label="t('audit.export.close')"
          @click="open = false"
        />
        <template v-else>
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
            :label="t('audit.export.confirm')"
            :loading="busy"
            :disabled="!ready"
            data-testid="audit-export-confirm"
            @click="exportLog"
          />
        </template>
      </div>
    </template>
  </UModal>
</template>
