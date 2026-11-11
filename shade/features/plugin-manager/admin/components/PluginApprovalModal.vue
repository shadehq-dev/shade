<script setup lang="ts">
import type { CapabilityConsent } from '../../shared/capabilities'
import type { ApprovalChecks, ApprovalFinding, PendingApproval, SecondFactors } from '../../shared/trust'

/**
 * Approving one server package (decision 0007 point 6; plugin platform design §2.3): the plain warning; its checks,
 * each finding acknowledged; the consent generated from its declaration, as at install; signing in again with the
 * password and a two-factor code or a passkey; the plugin's name typed. An admin with neither two-factor nor a passkey
 * is sent to their account page before anything is asked. Approving signs in again first (a ticket for five minutes,
 * single use), then approves with it.
 */
interface ReviewSummary {
  previousVersion: string | null
  consent: CapabilityConsent
  uses: string[]
}
interface Review {
  pending: PendingApproval
  checks: ApprovalChecks
  advisoriesAsOf: string
  summary: ReviewSummary | null
  problems: string[]
  factors: SecondFactors
}

const props = defineProps<{ pending: PendingApproval }>()
const emit = defineEmits<{ close: [], done: [] }>()

const { t } = useI18n()
const toast = useToast()
const passkeys = usePasskeyAssertion()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const review = ref<Review | null>(null)
const loadError = ref<string | null>(null)
const acknowledged = ref<string[]>([])
const optionalOn = ref<Record<string, boolean>>({})
const method = ref<'code' | 'passkey'>('code')
const password = ref('')
const code = ref('')
const typedName = ref('')
const busy = ref(false)

onMounted(async () => {
  try {
    review.value = await $fetch<Review>(`/api/plugins/approvals/${encodeURIComponent(props.pending.name)}`)
    const consent = review.value.summary?.consent
    optionalOn.value = Object.fromEntries((consent?.capabilities ?? []).filter(item => item.need === 'optional').map(item => [item.name, item.on]))
    method.value = review.value.factors.twoFactor ? 'code' : 'passkey'
  } catch (error) {
    loadError.value = apiErrorMessage(error)
  }
})

const hasSecondFactor = computed(() => !!review.value && (review.value.factors.twoFactor || review.value.factors.passkey))
const findingWords = (finding: ApprovalFinding) => t(`pluginManager.approval.finding.${finding.kind}`, { subject: finding.subject, detail: finding.detail ?? '' })
const findingItems = computed(() => (review.value?.checks.findings ?? []).map(finding => ({ label: findingWords(finding), value: finding.id })))
const allAcknowledged = computed(() => (review.value?.checks.findings ?? []).every(finding => acknowledged.value.includes(finding.id)))
const canApprove = computed(() => !!review.value?.summary && !review.value.problems.length && !review.value.summary.consent.refused.length
  && hasSecondFactor.value && allAcknowledged.value && typedName.value.trim() === props.pending.name && !!password.value
  && (method.value === 'passkey' || !!code.value.trim()))

/** The second factor: the code typed, or a passkey assertion for a fresh challenge. */
async function secondFactor(): Promise<{ code: string } | { passkey: Record<string, unknown> } | null> {
  if (method.value === 'code') return { code: code.value.trim() }
  const options = await $fetch<Parameters<typeof passkeys.assert>[0]>('/api/plugins/approvals/reauthenticate/options', { method: 'POST' })
  const assertion = await passkeys.assert(options)
  if (!assertion) {
    toast.add({ title: t('pluginManager.approval.passkeyFailed'), color: 'error' })
    return null
  }
  return { passkey: assertion }
}

async function approve() {
  if (!review.value?.summary) return
  busy.value = true
  try {
    const factor = await secondFactor()
    if (!factor) return
    const { hash, name } = review.value.pending
    const { ticket } = await $fetch<{ ticket: string }>('/api/plugins/approvals/reauthenticate', { method: 'POST', body: { name, hash, password: password.value, ...factor } })
    const capabilities = Object.fromEntries(review.value.summary.consent.capabilities.map(item => [item.name, { on: item.need === 'required' || !!optionalOn.value[item.name] }]))
    await $fetch(`/api/plugins/approvals/${encodeURIComponent(name)}/approve`, {
      method: 'POST',
      body: { hash, ticket, confirm: typedName.value.trim(), accepted: { capabilities, uses: review.value.summary.uses }, acknowledged: acknowledged.value }
    })
    toast.add({ title: t('pluginManager.approval.approvedToast', { name }), color: 'success' })
    emit('done')
  } catch (error) {
    toast.add({ title: t('pluginManager.approval.approveFailed'), description: apiErrorMessage(error), color: 'error' })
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
    :dismissible="!busy"
    :close="!busy"
    :title="t('pluginManager.approval.modalTitle', { name: pending.name })"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="flex flex-col gap-4 text-sm" data-testid="plugin-approval">
        <UAlert
          color="error"
          variant="subtle"
          icon="i-lucide-shield-alert"
          :description="t('pluginManager.approval.warning')"
        />
        <div>
          <p class="font-medium text-highlighted">
            {{ t('pluginManager.approval.package', { name: pending.name, version: pending.version }) }}
          </p>
          <p v-if="pending.description" class="text-muted">
            {{ pending.description }}
          </p>
          <code class="block break-all text-xs text-muted" :title="t('pluginManager.approval.hash')">{{ pending.hash }}</code>
        </div>

        <p v-if="!review && !loadError" class="text-muted">
          {{ t('pluginManager.approval.loading') }}
        </p>
        <UAlert
          v-if="loadError"
          color="error"
          variant="subtle"
          :title="t('pluginManager.approval.loadFailed')"
          :description="loadError"
        />

        <template v-if="review">
          <!-- An admin with neither second factor is told so before anything is asked (decision 0007 point 6). -->
          <UAlert
            v-if="!hasSecondFactor"
            color="error"
            variant="subtle"
            icon="i-lucide-key-round"
            :description="t('pluginManager.approval.needsSecondFactor')"
            data-testid="plugin-approval-needs-second-factor"
          >
            <template #actions>
              <UButton
                to="/account"
                color="neutral"
                variant="outline"
                size="sm"
                :label="t('pluginManager.approval.accountPage')"
              />
            </template>
          </UAlert>

          <template v-else>
            <UAlert
              v-if="review.problems.length"
              color="error"
              variant="subtle"
              :title="t('pluginManager.approval.cannotApprove')"
              :description="review.problems.join(' ')"
              data-testid="plugin-approval-problems"
            />

            <section class="flex flex-col gap-2" data-testid="plugin-approval-checks">
              <h3 class="font-medium text-highlighted">
                {{ t('pluginManager.approval.checks') }}
              </h3>
              <p class="text-xs text-muted">
                {{ t('pluginManager.approval.checksHelp') }}
              </p>
              <dl class="flex flex-col gap-2">
                <div>
                  <dt class="text-muted">
                    {{ t('pluginManager.approval.imports') }}
                  </dt>
                  <dd v-if="review.checks.imports.length" class="flex flex-wrap gap-1">
                    <span v-for="item in review.checks.imports" :key="item.module" class="inline-flex items-center gap-1">
                      <code class="rounded bg-elevated px-1 text-xs">{{ item.module }}</code>
                      <UBadge
                        v-if="item.risky"
                        color="warning"
                        variant="subtle"
                        size="sm"
                        :label="t('pluginManager.approval.risky')"
                      />
                    </span>
                  </dd>
                  <dd v-else>
                    {{ t('pluginManager.approval.noImports') }}
                  </dd>
                </div>
                <div>
                  <dt class="text-muted">
                    {{ t('pluginManager.approval.declared') }}
                  </dt>
                  <dd class="text-xs text-muted">
                    {{ t('pluginManager.approval.declaredHelp') }}
                  </dd>
                  <dd v-if="review.checks.declared.uses.length">
                    {{ t('pluginManager.approval.uses') }}: <code class="text-xs">{{ review.checks.declared.uses.join(', ') }}</code>
                  </dd>
                  <dd v-if="review.checks.declared.adminPlaces.length">
                    {{ t('pluginManager.approval.adminPlaces') }}: <code class="text-xs">{{ review.checks.declared.adminPlaces.join(', ') }}</code>
                  </dd>
                </div>
                <div data-testid="plugin-approval-vulnerable">
                  <dt class="text-muted">
                    {{ t('pluginManager.approval.vulnerable', { date: formatDate(review.advisoriesAsOf) }) }}
                  </dt>
                  <dd v-if="!review.checks.vulnerable">
                    {{ t('pluginManager.approval.vulnerableUnknown') }}
                  </dd>
                  <dd v-else-if="!review.checks.vulnerable.advisories.length">
                    {{ t('pluginManager.approval.vulnerableNone', { count: review.checks.vulnerable.bundled }) }}
                  </dd>
                  <template v-else>
                    <dd v-for="item in review.checks.vulnerable.advisories" :key="`${item.bundled}:${item.id}`">
                      <code class="text-xs">{{ item.bundled }}</code> {{ item.id }}: {{ item.summary }}
                    </dd>
                  </template>
                </div>
                <div>
                  <dt class="text-muted">
                    {{ t('pluginManager.approval.hosts') }}
                  </dt>
                  <dd>{{ review.checks.hosts.declared.length ? t('pluginManager.approval.hostsDeclared', { hosts: review.checks.hosts.declared.join(', ') }) : t('pluginManager.approval.hostsNone') }}</dd>
                  <dd v-if="review.checks.hosts.undeclared.length">
                    {{ t('pluginManager.approval.hostsUndeclared', { hosts: review.checks.hosts.undeclared.join(', ') }) }}
                  </dd>
                </div>
                <div>
                  <dd v-if="review.checks.testEntries.length">
                    {{ t('pluginManager.approval.testEntries', { entries: review.checks.testEntries.join(', ') }) }}
                  </dd>
                  <dd>{{ review.checks.environmentReads ? t('pluginManager.approval.environment', { count: review.checks.environmentReads }) : t('pluginManager.approval.noEnvironment') }}</dd>
                </div>
                <div>
                  <dt class="text-muted">
                    {{ t('pluginManager.approval.stylesheet') }}
                  </dt>
                  <dd>{{ review.checks.stylesheetScoped === null ? t('pluginManager.approval.stylesheetNone') : review.checks.stylesheetScoped ? t('pluginManager.approval.stylesheetScoped') : t('pluginManager.approval.stylesheetUnscoped') }}</dd>
                </div>
              </dl>
              <UCheckboxGroup
                v-if="findingItems.length"
                v-model="acknowledged"
                :items="findingItems"
                :legend="t('pluginManager.approval.acknowledgeTitle')"
                :description="t('pluginManager.approval.acknowledgeHelp')"
                data-testid="plugin-approval-findings"
              />
              <p v-else class="text-muted">
                {{ t('pluginManager.approval.noFindings') }}
              </p>
            </section>

            <CapabilityConsentList
              v-if="review.summary"
              v-model:on="optionalOn"
              :consent="review.summary.consent"
              :update="!!review.summary.previousVersion"
              :previous-version="review.summary.previousVersion"
              test-prefix="plugin-approval"
            />

            <section class="flex flex-col gap-2">
              <h3 class="font-medium text-highlighted">
                {{ t('pluginManager.approval.reauthenticate') }}
              </h3>
              <p class="text-xs text-muted">
                {{ t('pluginManager.approval.reauthenticateHelp') }}
              </p>
              <UFormField :label="t('pluginManager.approval.password')" name="password">
                <UInput
                  v-model="password"
                  type="password"
                  autocomplete="current-password"
                  class="w-full"
                  data-testid="plugin-approval-password"
                />
              </UFormField>
              <UFormField v-if="method === 'code'" :label="t('pluginManager.approval.code')" name="code">
                <UInput
                  v-model="code"
                  autocomplete="one-time-code"
                  class="w-full"
                  data-testid="plugin-approval-code"
                />
              </UFormField>
              <p v-else class="text-muted">
                {{ t('pluginManager.approval.passkey') }}
              </p>
              <UButton
                v-if="review.factors.twoFactor && review.factors.passkey"
                color="neutral"
                variant="link"
                class="self-start px-0"
                :label="method === 'code' ? t('pluginManager.approval.usePasskey') : t('pluginManager.approval.useCode')"
                @click="method = method === 'code' ? 'passkey' : 'code'"
              />
            </section>

            <UFormField :label="t('pluginManager.approval.typeName', { name: pending.name })" name="typedName">
              <UInput
                v-model="typedName"
                autocomplete="off"
                class="w-full"
                data-testid="plugin-approval-name"
              />
            </UFormField>
          </template>
        </template>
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
          color="warning"
          :icon="method === 'passkey' ? 'i-lucide-key-round' : undefined"
          :label="t('pluginManager.approval.approve')"
          :loading="busy"
          :disabled="!canApprove"
          data-testid="plugin-approval-confirm"
          @click="approve"
        />
      </div>
    </template>
  </UModal>
</template>
