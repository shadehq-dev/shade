<script setup lang="ts">
import type { ApprovedProgram, ProgramSecondFactors, ProgramView } from '../../shared/programs'

/**
 * Approving one program (decision 0002 point 14): the plain warning; what its declaration asks for (image and digest, limits,
 * ports, the hosts it calls, the actions its token may perform, the personal data it keeps); signing in again with the
 * password and a two-factor code or a passkey; the program's name typed. An admin with neither two-factor nor a passkey
 * is sent to their account page before anything is asked. Approved on an instance without a host, it shows the
 * program's token once; with a host there is none to show, since every start gives the program a new one (step H6).
 */
const props = defineProps<{ program: ProgramView }>()
const emit = defineEmits<{ close: [], done: [] }>()

const { t } = useI18n()
const toast = useToast()
const passkeys = usePasskeyAssertion()
const open = ref(true)
watch(open, (value) => {
  if (value) return
  if (token.value) emit('done')
  else emit('close')
})

const factors = ref<ProgramSecondFactors | null>(null)
const loadError = ref<string | null>(null)
const method = ref<'code' | 'passkey'>('code')
const password = ref('')
const code = ref('')
const typedName = ref('')
const busy = ref(false)
/** The token, shown once after approving. */
const token = ref<string | null>(null)

onMounted(async () => {
  try {
    factors.value = await $fetch<ProgramSecondFactors>('/api/programs/approve/factors')
    method.value = factors.value.twoFactor ? 'code' : 'passkey'
  } catch (error) {
    loadError.value = apiErrorMessage(error)
  }
})

const declaration = computed(() => props.program.declaration)
const uses = computed(() => declaration.value.capabilities.uses ?? [])
const hosts = computed(() => declaration.value.capabilities.network?.hosts ?? [])
const personalData = computed(() => declaration.value.capabilities.personalData)
const hasSecondFactor = computed(() => !!factors.value && (factors.value.twoFactor || factors.value.passkey))
const canApprove = computed(() => hasSecondFactor.value && typedName.value.trim() === props.program.name && !!password.value
  && (method.value === 'passkey' || !!code.value.trim()))

/** The second factor: the code typed, or a passkey assertion for a fresh challenge. */
async function secondFactor(): Promise<{ code: string } | { passkey: Record<string, unknown> } | null> {
  if (method.value === 'code') return { code: code.value.trim() }
  const options = await $fetch<Parameters<typeof passkeys.assert>[0]>('/api/programs/approve/options', { method: 'POST' })
  const assertion = await passkeys.assert(options)
  if (!assertion) {
    toast.add({ title: t('programs.approval.passkeyFailed'), color: 'error' })
    return null
  }
  return { passkey: assertion }
}

async function approve() {
  busy.value = true
  try {
    const factor = await secondFactor()
    if (!factor) return
    const approved = await $fetch<ApprovedProgram>(`/api/programs/${encodeURIComponent(props.program.name)}/approve`, {
      method: 'POST',
      body: { confirm: typedName.value.trim(), password: password.value, ...factor }
    })
    if (approved.token) {
      token.value = approved.token
      toast.add({ title: t('programs.approval.approved', { name: props.program.name }), color: 'success' })
    } else {
      // With a host: no token to copy, the host gives the program a new one at every start.
      toast.add({ title: t('programs.approval.approvedOnHost', { name: props.program.name }), color: 'success' })
      emit('done')
    }
    // Approved all the same: starting it from the list registers it with the host again.
    if (approved.hostError) toast.add({ title: t('programs.host.approvedNotOnHost', { name: props.program.name, error: approved.hostError }), color: 'warning' })
  } catch (error) {
    toast.add({ title: t('programs.approval.approveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    password.value = ''
    code.value = ''
    busy.value = false
  }
}

async function copyToken() {
  try {
    await navigator.clipboard.writeText(token.value!)
    toast.add({ title: t('programs.approval.copied'), color: 'success' })
  } catch {
    toast.add({ title: t('programs.approval.copyFailed'), color: 'warning' })
  }
}
</script>

<template>
  <!-- While it approves it stays open: closed, the answer (a token to copy) would have nowhere to go. -->
  <UModal
    v-model:open="open"
    :title="t('programs.approval.modalTitle', { name: program.name })"
    :dismissible="!busy"
    :close="!busy"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div v-if="token" class="flex flex-col gap-4 text-sm" data-testid="program-token">
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="t('programs.approval.copyNow')"
          :description="t('programs.approval.notShownAgain')"
        />
        <UInput
          :model-value="token"
          readonly
          class="w-full font-mono"
          :aria-label="t('programs.approval.token')"
          data-testid="program-token-value"
        >
          <template #trailing>
            <UButton
              icon="i-lucide-copy"
              size="xs"
              color="neutral"
              variant="ghost"
              :aria-label="t('programs.approval.copy')"
              :title="t('programs.approval.copy')"
              @click="copyToken"
            />
          </template>
        </UInput>
      </div>

      <div v-else class="flex flex-col gap-4 text-sm" data-testid="program-approval">
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-shield-alert"
          :description="t('programs.approval.warning')"
        />
        <div>
          <p class="font-medium text-highlighted">
            {{ program.name }}
          </p>
          <p class="text-muted">
            {{ program.description }}
          </p>
        </div>

        <dl class="flex flex-col gap-2" data-testid="program-approval-declaration">
          <div>
            <dt class="text-muted">
              {{ t('programs.approval.image') }}
            </dt>
            <dd><code class="break-all text-xs">{{ declaration.image }}</code></dd>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('programs.approval.limits') }}
            </dt>
            <dd>{{ t('programs.approval.limitsValue', { cpus: declaration.limits.cpus, memory: declaration.limits.memoryMb, disk: declaration.limits.diskMb, pids: declaration.limits.pids }) }}</dd>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('programs.approval.ports') }}
            </dt>
            <dd>{{ declaration.ports.length ? declaration.ports.join(', ') : t('programs.approval.noPorts') }}</dd>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('programs.approval.hosts') }}
            </dt>
            <dd>{{ hosts.length ? hosts.join(', ') : t('programs.approval.noHosts') }}</dd>
          </div>
          <div data-testid="program-approval-uses">
            <dt class="text-muted">
              {{ t('programs.approval.uses') }}
            </dt>
            <dd v-if="uses.length" class="flex flex-wrap gap-1">
              <code v-for="action in uses" :key="action" class="rounded bg-elevated px-1 text-xs">{{ action }}</code>
            </dd>
            <dd v-else>
              {{ t('programs.approval.noUses') }}
            </dd>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('programs.approval.personalData') }}
            </dt>
            <dd>{{ personalData ? t('programs.approval.personalDataValue', { purpose: personalData.purpose, kept: t(`programs.approval.kept.${personalData.kept}`) }) : t('programs.approval.noPersonalData') }}</dd>
          </div>
        </dl>

        <p v-if="!factors && !loadError" class="text-muted">
          {{ t('programs.approval.loading') }}
        </p>
        <UAlert
          v-if="loadError"
          color="error"
          variant="subtle"
          :description="loadError"
        />

        <!-- An admin with neither second factor is told so before anything is asked. -->
        <UAlert
          v-if="factors && !hasSecondFactor"
          color="error"
          variant="subtle"
          icon="i-lucide-key-round"
          :description="t('programs.approval.needsSecondFactor')"
          data-testid="program-approval-needs-second-factor"
        >
          <template #actions>
            <UButton
              to="/profile"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('programs.approval.accountPage')"
            />
          </template>
        </UAlert>

        <template v-if="factors && hasSecondFactor">
          <section class="flex flex-col gap-2">
            <h3 class="font-medium text-highlighted">
              {{ t('programs.approval.reauthenticate') }}
            </h3>
            <p class="text-xs text-muted">
              {{ t('programs.approval.reauthenticateHelp') }}
            </p>
            <UFormField :label="t('programs.approval.password')" name="password">
              <UInput
                v-model="password"
                type="password"
                autocomplete="current-password"
                class="w-full"
                data-testid="program-approval-password"
              />
            </UFormField>
            <UFormField v-if="method === 'code'" :label="t('programs.approval.code')" name="code">
              <UInput
                v-model="code"
                autocomplete="one-time-code"
                class="w-full"
                data-testid="program-approval-code"
              />
            </UFormField>
            <p v-else class="text-muted">
              {{ t('programs.approval.passkey') }}
            </p>
            <UButton
              v-if="factors.twoFactor && factors.passkey"
              color="neutral"
              variant="link"
              class="self-start px-0"
              :label="method === 'code' ? t('programs.approval.usePasskey') : t('programs.approval.useCode')"
              @click="method = method === 'code' ? 'passkey' : 'code'"
            />
          </section>

          <UFormField :label="t('programs.approval.typeName', { name: program.name })" name="typedName">
            <UInput
              v-model="typedName"
              autocomplete="off"
              class="w-full"
              data-testid="program-approval-name"
            />
          </UFormField>
        </template>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          v-if="token"
          :label="t('programs.approval.done')"
          data-testid="program-token-done"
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
            color="warning"
            :icon="method === 'passkey' ? 'i-lucide-key-round' : undefined"
            :label="t('programs.approval.approve')"
            :loading="busy"
            :disabled="!canApprove"
            data-testid="program-approval-confirm"
            @click="approve"
          />
        </template>
      </div>
    </template>
  </UModal>
</template>
