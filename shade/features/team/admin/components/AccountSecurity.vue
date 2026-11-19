<script setup lang="ts">
import { renderSVG } from 'uqr'
import type { TwoFactorSetup } from '../../shared/auth'
import type { Passkey } from '../composables/usePasskeys'

/**
 * Two-factor and passkeys for the signed-in editor (account page). Two-factor: password → QR code and backup codes
 * → first code from the app turns it on; turning it off asks for the password again. Passkeys: add (the browser asks
 * for Touch ID, Windows Hello or a security key), list, remove.
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const { teamMember, fetch: refreshUser } = useSession()
const passkeys = usePasskeys()

// ─── two-factor ──────────────────────────────────────────────────────────────────────────────────

/** `idle` → `password` (confirm who you are) → `scan` (QR code, backup codes, first code). */
const stage = ref<'idle' | 'password' | 'scan'>('idle')
const intent = ref<'enable' | 'disable'>('enable')
const password = ref('')
const code = ref('')
const setup = ref<TwoFactorSetup>()
const busy = ref(false)
const fieldError = ref<string>()

// The SVG comes from uqr, built from our own server's otpauth link: rectangles only, no markup from team members.
const qr = computed(() => setup.value ? renderSVG(setup.value.totpURI, { border: 1 }) : '')
const secret = computed(() => setup.value ? new URL(setup.value.totpURI).searchParams.get('secret') ?? '' : '')

function begin(next: 'enable' | 'disable') {
  intent.value = next
  stage.value = 'password'
  password.value = ''
  fieldError.value = undefined
}

function cancel() {
  stage.value = 'idle'
  setup.value = undefined
  code.value = ''
  password.value = ''
}

async function submitPassword() {
  busy.value = true
  fieldError.value = undefined
  try {
    if (intent.value === 'enable') {
      setup.value = await $fetch<TwoFactorSetup>('/api/me/two-factor/start', { method: 'POST', body: { password: password.value } })
      stage.value = 'scan'
    } else {
      await $fetch('/api/me/two-factor/disable', { method: 'POST', body: { password: password.value } })
      await refreshUser({ force: true })
      toast.add({ title: t('team.security.twoFactorOff'), color: 'success' })
      cancel()
    }
  } catch (error) {
    fieldError.value = apiFormErrors(error)[0]?.message ?? apiErrorMessage(error)
  } finally {
    busy.value = false
  }
}

async function submitCode() {
  busy.value = true
  fieldError.value = undefined
  try {
    await $fetch('/api/me/two-factor/confirm', { method: 'POST', body: { code: code.value } })
    await refreshUser({ force: true })
    toast.add({ title: t('team.security.twoFactorOn'), description: t('team.security.twoFactorOnDescription'), color: 'success' })
    cancel()
  } catch (error) {
    fieldError.value = apiFormErrors(error)[0]?.message ?? apiErrorMessage(error)
  } finally {
    busy.value = false
  }
}

async function copyBackupCodes() {
  await navigator.clipboard.writeText(setup.value?.backupCodes.join('\n') ?? '')
  toast.add({ title: t('team.security.backupCodesCopied'), color: 'success' })
}

// ─── passkeys ────────────────────────────────────────────────────────────────────────────────────

const keys = ref<Passkey[]>([])
const newKeyName = ref('')
/** The password, asked before a passkey is added (a session alone is not enough, review F2). */
const keyPassword = ref('')
const keyPasswordError = ref<string>()
const adding = ref(false)

/** Why the passkeys could not be listed: shown with a retry, not as an empty list. */
const keysError = ref<unknown>(null)

async function loadKeys() {
  if (!passkeys.supported) return
  try {
    keys.value = await passkeys.list()
    keysError.value = null
  } catch (error) {
    keysError.value = error
  }
}

async function addKey() {
  adding.value = true
  keyPasswordError.value = undefined
  try {
    try {
      await $fetch('/api/me/passkeys/allow', { method: 'POST', body: { password: keyPassword.value } })
    } catch (error) {
      keyPasswordError.value = apiFormErrors(error)[0]?.message ?? apiErrorMessage(error)
      return
    }
    keyPassword.value = ''
    const failed = await passkeys.add(newKeyName.value.trim() || t('team.security.defaultPasskeyName'))
    if (failed) {
      // Better Auth's text is English and technical: for the console, not the toast.
      console.warn('[passkeys] adding failed:', failed.details)
      toast.add({ title: t('team.security.passkeyAddFailed'), description: t('team.security.passkeyAddFailedHelp'), color: 'error' })
      return
    }
    newKeyName.value = ''
    toast.add({ title: t('team.security.passkeyAdded'), color: 'success' })
    await loadKeys()
  } finally {
    adding.value = false
  }
}

/** The passkey being renamed, and its new name. */
const renaming = ref<string | null>(null)
const renameTo = ref('')
function startRename(key: Passkey) {
  renaming.value = key.id
  renameTo.value = key.name ?? ''
}
async function saveRename(key: Passkey) {
  const name = renameTo.value.trim()
  if (!name || name === key.name) {
    renaming.value = null
    return
  }
  try {
    await passkeys.rename(key.id, name)
    renaming.value = null
    await loadKeys()
  } catch (error) {
    toast.add({ title: t('team.security.passkeyRenameFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function removeKey(key: Passkey) {
  const ok = await confirm({
    title: t('team.security.removePasskeyTitle', { name: key.name || t('team.security.defaultPasskeyName') }),
    description: t('team.security.removePasskeyDescription'),
    confirmLabel: t('common.actions.remove'),
    danger: true
  })
  if (!ok) return
  try {
    await passkeys.remove(key.id)
    await loadKeys()
  } catch (error) {
    toast.add({ title: t('team.security.passkeyRemoveFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

onMounted(async () => {
  await Promise.all([loadKeys(), refreshUser({ force: true })])
})
</script>

<template>
  <UPageCard :title="t('team.security.title')" :description="t('team.security.description')" variant="subtle">
    <section class="flex flex-col gap-3">
      <div class="flex items-center justify-between gap-4">
        <div>
          <p class="font-medium text-highlighted">
            {{ t('team.security.twoFactor') }}
          </p>
          <p class="text-sm text-muted">
            {{ teamMember?.twoFactorEnabled ? t('team.security.twoFactorEnabled') : t('team.security.twoFactorHelp') }}
          </p>
        </div>
        <UButton
          v-if="stage === 'idle'"
          :label="teamMember?.twoFactorEnabled ? t('team.security.turnOff') : t('team.security.turnOn')"
          :color="teamMember?.twoFactorEnabled ? 'neutral' : 'primary'"
          :variant="teamMember?.twoFactorEnabled ? 'outline' : 'solid'"
          @click="begin(teamMember?.twoFactorEnabled ? 'disable' : 'enable')"
        />
      </div>

      <form v-if="stage === 'password'" class="flex flex-col gap-3" @submit.prevent="submitPassword">
        <UFormField :label="t('team.security.confirmPassword')" :error="fieldError" required>
          <UInput
            v-model="password"
            type="password"
            autocomplete="current-password"
            autofocus
            class="w-full"
          />
        </UFormField>
        <div class="flex gap-2">
          <UButton type="submit" :label="t('common.actions.confirm')" :loading="busy" />
          <UButton
            color="neutral"
            variant="ghost"
            :label="t('common.actions.cancel')"
            @click="cancel"
          />
        </div>
      </form>

      <form v-if="stage === 'scan' && setup" class="flex flex-col gap-4" @submit.prevent="submitCode">
        <p class="text-sm">
          {{ t('team.security.scanHelp') }}
        </p>
        <div class="flex flex-wrap items-start gap-4">
          <!-- eslint-disable vue/no-v-html -- the QR code is SVG this screen made itself -->
          <div
            class="size-44 rounded-lg bg-white p-2 text-black"
            role="img"
            :aria-label="t('team.security.qrLabel')"
            v-html="qr"
          />
          <!-- eslint-enable vue/no-v-html -->
          <div class="flex min-w-0 flex-1 flex-col gap-2 text-sm">
            <p class="text-muted">
              {{ t('team.security.manualKey') }}
            </p>
            <code class="rounded bg-elevated px-2 py-1 break-all">{{ secret }}</code>
          </div>
        </div>
        <div class="flex flex-col gap-2">
          <p class="text-sm font-medium text-highlighted">
            {{ t('team.security.backupCodes') }}
          </p>
          <p class="text-sm text-muted">
            {{ t('team.security.backupCodesHelp') }}
          </p>
          <ul class="grid grid-cols-2 gap-1 font-mono text-sm sm:grid-cols-5">
            <li v-for="backup in setup.backupCodes" :key="backup">
              {{ backup }}
            </li>
          </ul>
          <UButton
            class="w-fit"
            color="neutral"
            variant="outline"
            icon="i-lucide-copy"
            :label="t('team.security.copyBackupCodes')"
            @click="copyBackupCodes"
          />
        </div>
        <UFormField :label="t('team.security.firstCode')" :error="fieldError" required>
          <UInput
            v-model="code"
            inputmode="numeric"
            autocomplete="one-time-code"
            class="w-40"
          />
        </UFormField>
        <div class="flex gap-2">
          <UButton type="submit" :label="t('team.security.turnOn')" :loading="busy" />
          <UButton
            color="neutral"
            variant="ghost"
            :label="t('common.actions.cancel')"
            @click="cancel"
          />
        </div>
      </form>
    </section>

    <USeparator v-if="passkeys.supported" />

    <section v-if="passkeys.supported" class="flex flex-col gap-3">
      <div>
        <p class="font-medium text-highlighted">
          {{ t('team.security.passkeys') }}
        </p>
        <p class="text-sm text-muted">
          {{ t('team.security.passkeysHelp') }}
        </p>
      </div>
      <ListError v-if="keysError" :error="keysError" @retry="loadKeys()" />
      <ul v-else-if="keys.length" class="divide-y divide-default rounded-xl border border-default">
        <li v-for="key in keys" :key="key.id" class="flex items-center justify-between gap-2 px-3 py-2 text-sm">
          <form v-if="renaming === key.id" class="flex flex-1 items-center gap-2" @submit.prevent="saveRename(key)">
            <UInput
              v-model="renameTo"
              :aria-label="t('team.security.passkeyName')"
              :maxlength="80"
              class="flex-1"
              autofocus
            />
            <UButton type="submit" size="sm" :label="t('common.actions.save')" />
            <UButton
              size="sm"
              color="neutral"
              variant="ghost"
              :label="t('common.actions.cancel')"
              @click="renaming = null"
            />
          </form>
          <template v-else>
            <span class="flex items-center gap-2">
              <UIcon name="i-lucide-key-round" class="text-muted" />
              {{ key.name || t('team.security.defaultPasskeyName') }}
            </span>
            <span class="flex items-center">
              <UButton
                size="sm"
                color="neutral"
                variant="ghost"
                icon="i-lucide-pencil"
                :aria-label="t('team.security.renamePasskey', { name: key.name || t('team.security.defaultPasskeyName') })"
                :title="t('team.security.renamePasskey', { name: key.name || t('team.security.defaultPasskeyName') })"
                @click="startRename(key)"
              />
              <UButton
                size="sm"
                color="neutral"
                variant="ghost"
                icon="i-lucide-trash-2"
                :aria-label="t('team.security.removePasskey')"
                :title="t('team.security.removePasskey')"
                @click="removeKey(key)"
              />
            </span>
          </template>
        </li>
      </ul>
      <form class="flex flex-wrap gap-2" @submit.prevent="addKey">
        <UInput
          v-model="newKeyName"
          :placeholder="t('team.security.passkeyNamePlaceholder')"
          :aria-label="t('team.security.passkeyName')"
          class="min-w-48 flex-1"
        />
        <UFormField :error="keyPasswordError" class="min-w-48 flex-1">
          <UInput
            v-model="keyPassword"
            type="password"
            autocomplete="current-password"
            required
            :placeholder="t('team.security.passkeyPassword')"
            :aria-label="t('team.security.passkeyPassword')"
            class="w-full"
          />
        </UFormField>
        <UButton
          type="submit"
          icon="i-lucide-plus"
          :label="t('team.security.addPasskey')"
          :loading="adding"
        />
      </form>
    </section>
  </UPageCard>
</template>
