<script setup lang="ts">
import type { TakeDataFactors, TakeDataResult } from '../../shared/take-data'

/**
 * Taking a copy of the instance's data (decision 0003 point 10), for every kind: the kind's own words on what the file
 * is (its props and the default slot), then signing in again with the password and a two-factor code or a passkey. The
 * confirmation gives a ticket for five minutes, and a form post with it makes the browser save the file as it streams.
 * Without email set up, the dialog says so and links to the Email screen (every admin is emailed about each copy); an
 * admin with neither second factor is sent to their account page before anything is asked. A kind that shows what the
 * copy holds (`showResult`: the audit export's count and SHA-256) asks for it with the same ticket while the browser
 * saves the file, and shows it in the `done` slot.
 */
const props = defineProps<{
  /** The kind of copy: `backup`, `instance` or `audit`. */
  kind: string
  /** What to take, as the kind takes it (a backup's `{ id }`). */
  options?: Record<string, unknown>
  title: string
  /** The confirm button's label, such as "Download". */
  confirmLabel: string
  /** The toast once the browser saves the file: its title ("The download has started") and its help. */
  started: string
  startedHelp: string
  /** The toast's title when it could not start. */
  failed: string
  /** What the kind still needs before it can be taken (an audit export's days): the button waits. */
  blocked?: boolean
  /** Ask for what the copy holds once it starts, and show it in the `done` slot. */
  showResult?: boolean
}>()
const emit = defineEmits<{ close: [], factors: [TakeDataFactors] }>()

const { t } = useI18n()
const toast = useToast()
const passkeys = usePasskeyAssertion()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const base = computed(() => `/api/instance/data/${encodeURIComponent(props.kind)}`)
const factors = ref<TakeDataFactors | null>(null)
const loadError = ref<string | null>(null)
const method = ref<'code' | 'passkey'>('code')
const password = ref('')
const code = ref('')
const busy = ref(false)
const done = ref<TakeDataResult | null>(null)

onMounted(async () => {
  try {
    factors.value = await $fetch<TakeDataFactors>(`${base.value}/factors`)
    method.value = factors.value.twoFactor ? 'code' : 'passkey'
    emit('factors', factors.value)
  } catch (error) {
    loadError.value = apiErrorMessage(error)
  }
})

const hasSecondFactor = computed(() => !!factors.value && (factors.value.twoFactor || factors.value.passkey))
const ready = computed(() => hasSecondFactor.value && !props.blocked && !!password.value && (method.value === 'passkey' || !!code.value.trim()))

/** The second factor: the code typed, or a passkey assertion for a fresh challenge. */
async function secondFactor(): Promise<{ code: string } | { passkey: Record<string, unknown> } | null> {
  if (method.value === 'code') return { code: code.value.trim() }
  const options = await $fetch<Parameters<typeof passkeys.assert>[0]>(`${base.value}/options`, { method: 'POST' })
  const assertion = await passkeys.assert(options)
  if (!assertion) {
    toast.add({ title: t('team.takeData.passkeyFailed'), color: 'error' })
    return null
  }
  return { passkey: assertion }
}

/** A form post the browser answers with a file to save: the copy streams to disk instead of into memory. */
function saveWith(ticket: string) {
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = base.value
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

/** How often, and how many times, the dialog asks for what the copy holds: it is known before the file's first byte. */
const RESULT_EVERY_MS = 1000
const RESULT_TRIES = 60

/** What the copy holds, once the server has measured it; null when it never started. */
async function resultOf(ticket: string): Promise<TakeDataResult | null> {
  for (let tries = 0; tries < RESULT_TRIES && open.value; tries++) {
    await new Promise(resolve => setTimeout(resolve, RESULT_EVERY_MS))
    const result = await $fetch<TakeDataResult>(`${base.value}/result`, { method: 'POST', body: { ticket } }).catch(() => null)
    if (result) return result
  }
  return null
}

async function take() {
  busy.value = true
  try {
    const factor = await secondFactor()
    if (!factor) return
    const { ticket } = await $fetch<{ ticket: string }>(`${base.value}/confirm`, {
      method: 'POST',
      body: { password: password.value, ...factor, options: props.options ?? {} }
    })
    saveWith(ticket)
    if (props.showResult) {
      done.value = await resultOf(ticket)
      if (!done.value) toast.add({ title: props.failed, description: t('team.takeData.noResult'), color: 'error' })
      return
    }
    toast.add({ title: props.started, description: props.startedHelp, color: 'success' })
    open.value = false
  } catch (error) {
    toast.add({ title: props.failed, description: apiErrorMessage(error), color: 'error' })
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
    :title="title"
    :dismissible="!busy"
    :close="!busy"
  >
    <template #body>
      <div v-if="done" class="flex flex-col gap-3 text-sm" data-testid="take-data-done">
        <slot name="done" :result="done" />
      </div>
      <div v-else class="flex flex-col gap-4 text-sm" data-testid="take-data">
        <slot />
        <p v-if="factors" class="text-muted">
          {{ t('team.takeData.seen', { count: factors.perDay }) }}
        </p>

        <p v-if="!factors && !loadError" class="text-muted">
          {{ t('team.takeData.loading') }}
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
          :description="t('team.takeData.needsEmail')"
          data-testid="take-data-email-first"
        >
          <template #actions>
            <UButton
              to="/email"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('team.takeData.emailPage')"
            />
          </template>
        </UAlert>
        <UAlert
          v-if="factors?.email && !hasSecondFactor"
          color="error"
          variant="subtle"
          icon="i-lucide-key-round"
          :description="t('team.takeData.needsSecondFactor')"
          data-testid="take-data-needs-second-factor"
        >
          <template #actions>
            <UButton
              to="/profile"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('team.takeData.accountPage')"
            />
          </template>
        </UAlert>

        <section v-if="factors?.email && hasSecondFactor" class="flex flex-col gap-2">
          <h3 class="font-medium text-highlighted">
            {{ t('team.takeData.reauthenticate') }}
          </h3>
          <UFormField :label="t('team.takeData.password')" name="password">
            <UInput
              v-model="password"
              type="password"
              autocomplete="current-password"
              class="w-full"
              data-testid="take-data-password"
            />
          </UFormField>
          <UFormField v-if="method === 'code'" :label="t('team.takeData.code')" name="code">
            <UInput
              v-model="code"
              autocomplete="one-time-code"
              class="w-full"
              data-testid="take-data-code"
            />
          </UFormField>
          <p v-else class="text-muted">
            {{ t('team.takeData.passkey', { confirm: confirmLabel }) }}
          </p>
          <UButton
            v-if="factors.twoFactor && factors.passkey"
            color="neutral"
            variant="link"
            class="self-start px-0"
            :label="method === 'code' ? t('team.takeData.usePasskey') : t('team.takeData.useCode')"
            @click="method = method === 'code' ? 'passkey' : 'code'"
          />
        </section>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          v-if="done"
          :label="t('team.takeData.close')"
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
            :label="confirmLabel"
            :loading="busy"
            :disabled="!ready"
            data-testid="take-data-confirm"
            @click="take"
          />
        </template>
      </div>
    </template>
  </UModal>
</template>
