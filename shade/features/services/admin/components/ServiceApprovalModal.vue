<script setup lang="ts">
import type { ApprovedService, ServiceSecondFactors, ServiceView } from '../../shared/services'

/**
 * Approving one service (decision 0002 point 14): the plain warning; what its declaration asks for (image and digest, limits,
 * ports, the hosts it calls, the actions its token may perform, the personal data it keeps); signing in again with the
 * password and a two-factor code or a passkey; the service's name typed. An admin with neither two-factor nor a passkey
 * is sent to their account page before anything is asked. Approved on an instance without a host, it shows the
 * service's token once; with a host there is none to show, since every start gives the service a new one (step H6).
 */
const props = defineProps<{ service: ServiceView }>()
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

const factors = ref<ServiceSecondFactors | null>(null)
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
    factors.value = await $fetch<ServiceSecondFactors>('/api/services/approve/factors')
    method.value = factors.value.twoFactor ? 'code' : 'passkey'
  } catch (error) {
    loadError.value = apiErrorMessage(error)
  }
})

const declaration = computed(() => props.service.declaration)
const uses = computed(() => declaration.value.capabilities.uses ?? [])
const hosts = computed(() => declaration.value.capabilities.network?.hosts ?? [])
const personalData = computed(() => declaration.value.capabilities.personalData)
const hasSecondFactor = computed(() => !!factors.value && (factors.value.twoFactor || factors.value.passkey))
const canApprove = computed(() => hasSecondFactor.value && typedName.value.trim() === props.service.name && !!password.value
  && (method.value === 'passkey' || !!code.value.trim()))

/** The second factor: the code typed, or a passkey assertion for a fresh challenge. */
async function secondFactor(): Promise<{ code: string } | { passkey: Record<string, unknown> } | null> {
  if (method.value === 'code') return { code: code.value.trim() }
  const options = await $fetch<Parameters<typeof passkeys.assert>[0]>('/api/services/approve/options', { method: 'POST' })
  const assertion = await passkeys.assert(options)
  if (!assertion) {
    toast.add({ title: t('services.approval.passkeyFailed'), color: 'error' })
    return null
  }
  return { passkey: assertion }
}

async function approve() {
  busy.value = true
  try {
    const factor = await secondFactor()
    if (!factor) return
    const approved = await $fetch<ApprovedService>(`/api/services/${encodeURIComponent(props.service.name)}/approve`, {
      method: 'POST',
      body: { confirm: typedName.value.trim(), password: password.value, ...factor }
    })
    if (approved.token) {
      token.value = approved.token
      toast.add({ title: t('services.approval.approved', { name: props.service.name }), color: 'success' })
    } else {
      // With a host: no token to copy, the host gives the service a new one at every start.
      toast.add({ title: t('services.approval.approvedOnHost', { name: props.service.name }), color: 'success' })
      emit('done')
    }
    // Approved all the same: starting it from the list registers it with the host again.
    if (approved.hostError) toast.add({ title: t('services.host.approvedNotOnHost', { name: props.service.name, error: approved.hostError }), color: 'warning' })
  } catch (error) {
    toast.add({ title: t('services.approval.approveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    password.value = ''
    code.value = ''
    busy.value = false
  }
}

async function copyToken() {
  try {
    await navigator.clipboard.writeText(token.value!)
    toast.add({ title: t('services.approval.copied'), color: 'success' })
  } catch {
    toast.add({ title: t('services.approval.copyFailed'), color: 'warning' })
  }
}
</script>

<template>
  <!-- While it approves it stays open: closed, the answer (a token to copy) would have nowhere to go. -->
  <UModal
    v-model:open="open"
    :title="t('services.approval.modalTitle', { name: service.name })"
    :dismissible="!busy"
    :close="!busy"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div v-if="token" class="flex flex-col gap-4 text-sm" data-testid="service-token">
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="t('services.approval.copyNow')"
          :description="t('services.approval.notShownAgain')"
        />
        <UInput
          :model-value="token"
          readonly
          class="w-full font-mono"
          :aria-label="t('services.approval.token')"
          data-testid="service-token-value"
        >
          <template #trailing>
            <UButton
              icon="i-lucide-copy"
              size="xs"
              color="neutral"
              variant="ghost"
              :aria-label="t('services.approval.copy')"
              :title="t('services.approval.copy')"
              @click="copyToken"
            />
          </template>
        </UInput>
      </div>

      <div v-else class="flex flex-col gap-4 text-sm" data-testid="service-approval">
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-shield-alert"
          :description="t('services.approval.warning')"
        />
        <div>
          <p class="font-medium text-highlighted">
            {{ service.name }}
          </p>
          <p class="text-muted">
            {{ service.description }}
          </p>
        </div>

        <dl class="flex flex-col gap-2" data-testid="service-approval-declaration">
          <div>
            <dt class="text-muted">
              {{ t('services.approval.image') }}
            </dt>
            <dd><code class="break-all text-xs">{{ declaration.image }}</code></dd>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('services.approval.limits') }}
            </dt>
            <dd>{{ t('services.approval.limitsValue', { cpus: declaration.limits.cpus, memory: declaration.limits.memoryMb, disk: declaration.limits.diskMb, pids: declaration.limits.pids }) }}</dd>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('services.approval.ports') }}
            </dt>
            <dd>{{ declaration.ports.length ? declaration.ports.join(', ') : t('services.approval.noPorts') }}</dd>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('services.approval.hosts') }}
            </dt>
            <dd>{{ hosts.length ? hosts.join(', ') : t('services.approval.noHosts') }}</dd>
          </div>
          <div data-testid="service-approval-uses">
            <dt class="text-muted">
              {{ t('services.approval.uses') }}
            </dt>
            <dd v-if="uses.length" class="flex flex-wrap gap-1">
              <code v-for="action in uses" :key="action" class="rounded bg-elevated px-1 text-xs">{{ action }}</code>
            </dd>
            <dd v-else>
              {{ t('services.approval.noUses') }}
            </dd>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('services.approval.personalData') }}
            </dt>
            <dd>{{ personalData ? t('services.approval.personalDataValue', { purpose: personalData.purpose, kept: t(`services.approval.kept.${personalData.kept}`) }) : t('services.approval.noPersonalData') }}</dd>
          </div>
        </dl>

        <p v-if="!factors && !loadError" class="text-muted">
          {{ t('services.approval.loading') }}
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
          :description="t('services.approval.needsSecondFactor')"
          data-testid="service-approval-needs-second-factor"
        >
          <template #actions>
            <UButton
              to="/account"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('services.approval.accountPage')"
            />
          </template>
        </UAlert>

        <template v-if="factors && hasSecondFactor">
          <section class="flex flex-col gap-2">
            <h3 class="font-medium text-highlighted">
              {{ t('services.approval.reauthenticate') }}
            </h3>
            <p class="text-xs text-muted">
              {{ t('services.approval.reauthenticateHelp') }}
            </p>
            <UFormField :label="t('services.approval.password')" name="password">
              <UInput
                v-model="password"
                type="password"
                autocomplete="current-password"
                class="w-full"
                data-testid="service-approval-password"
              />
            </UFormField>
            <UFormField v-if="method === 'code'" :label="t('services.approval.code')" name="code">
              <UInput
                v-model="code"
                autocomplete="one-time-code"
                class="w-full"
                data-testid="service-approval-code"
              />
            </UFormField>
            <p v-else class="text-muted">
              {{ t('services.approval.passkey') }}
            </p>
            <UButton
              v-if="factors.twoFactor && factors.passkey"
              color="neutral"
              variant="link"
              class="self-start px-0"
              :label="method === 'code' ? t('services.approval.usePasskey') : t('services.approval.useCode')"
              @click="method = method === 'code' ? 'passkey' : 'code'"
            />
          </section>

          <UFormField :label="t('services.approval.typeName', { name: service.name })" name="typedName">
            <UInput
              v-model="typedName"
              autocomplete="off"
              class="w-full"
              data-testid="service-approval-name"
            />
          </UFormField>
        </template>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          v-if="token"
          :label="t('services.approval.done')"
          data-testid="service-token-done"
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
            :label="t('services.approval.approve')"
            :loading="busy"
            :disabled="!canApprove"
            data-testid="service-approval-confirm"
            @click="approve"
          />
        </template>
      </div>
    </template>
  </UModal>
</template>
