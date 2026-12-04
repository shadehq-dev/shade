<script setup lang="ts">
import { packageInstallConsent } from '../../shared/install'
import type { ModulePackageSummary } from '../../shared/packages'
import type { ApprovalChecks, ApprovalFinding, PendingApproval, SecondFactors } from '../../shared/trust'

/**
 * Approving one server package (decision 0011 point 6; module platform design §2.3), on the one install screen
 * (ModuleInstallModal, batch B4b of decision 0002): its checks, each finding acknowledged; the consent generated from
 * its declaration, as at install; signing in again with the password and a two-factor code or a passkey; the module's
 * name typed. An admin with neither two-factor nor a passkey is sent to their account page before anything is asked.
 * Approving signs in again first (a ticket for five minutes, single use), then approves with it.
 */
interface Review {
  pending: PendingApproval
  checks: ApprovalChecks
  advisoriesAsOf: string
  summary: ModulePackageSummary | null
  problems: string[]
  factors: SecondFactors
}

const props = defineProps<{ pending: PendingApproval }>()
const emit = defineEmits<{ close: [], done: [] }>()

const { t } = useI18n()
const toast = useToast()

const review = ref<Review | null>(null)
const loadError = ref<string | null>(null)
const acknowledged = ref<string[]>([])
const password = ref('')
const busy = ref(false)
const { method, code, secondFactor } = useSecondFactor('/api/packages/approvals/reauthenticate/options', () => t('packages.approval.passkeyFailed'))

onMounted(async () => {
  try {
    review.value = await $fetch<Review>(`/api/packages/approvals/${encodeURIComponent(props.pending.name)}`)
    method.value = review.value.factors.twoFactor ? 'code' : 'passkey'
  } catch (error) {
    loadError.value = apiErrorMessage(error)
  }
})

const hasSecondFactor = computed(() => !!review.value && (review.value.factors.twoFactor || review.value.factors.passkey))
/** The consent once it can be approved: loaded, with a second factor to sign in again, and nothing in the way. */
const consent = computed(() => review.value?.summary && hasSecondFactor.value && !review.value.problems.length ? packageInstallConsent(review.value.summary, 'approval') : null)
const findingWords = (finding: ApprovalFinding) => t(`packages.approval.finding.${finding.kind}`, { subject: finding.subject, detail: finding.detail ?? '' })
const findingItems = computed(() => (review.value?.checks.findings ?? []).map(finding => ({ label: findingWords(finding), value: finding.id })))
const allAcknowledged = computed(() => (review.value?.checks.findings ?? []).every(finding => acknowledged.value.includes(finding.id)))
const ready = computed(() => allAcknowledged.value && !!password.value && (method.value === 'passkey' || !!code.value.trim()))

async function approve(capabilities: Record<string, { on: boolean }>) {
  if (!review.value?.summary) return
  busy.value = true
  try {
    const factor = await secondFactor()
    if (!factor) return
    const { hash, name } = review.value.pending
    const { ticket } = await $fetch<{ ticket: string }>('/api/packages/approvals/reauthenticate', { method: 'POST', body: { name, hash, password: password.value, ...factor } })
    // The install screen let it through only once its name was typed.
    await $fetch(`/api/packages/approvals/${encodeURIComponent(name)}/approve`, {
      method: 'POST',
      body: { hash, ticket, confirm: name, accepted: { capabilities, uses: review.value.summary.uses }, acknowledged: acknowledged.value }
    })
    toast.add({ title: t('packages.approval.approvedToast', { name }), color: 'success' })
    emit('done')
  } catch (error) {
    toast.add({ title: t('packages.approval.approveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    password.value = ''
    code.value = ''
    busy.value = false
  }
}
</script>

<template>
  <ModuleInstallModal
    :consent="consent"
    :name="pending.name"
    :busy="busy"
    :ready="ready"
    @close="emit('close')"
    @confirm="approve"
  >
    <template #package>
      <div data-testid="plugin-approval">
        <p v-if="!consent" class="font-medium text-highlighted">
          {{ t('packages.approval.package', { name: pending.name, version: pending.version }) }}
        </p>
        <code class="block break-all text-xs text-muted" :title="t('packages.approval.hash')">{{ pending.hash }}</code>
      </div>
    </template>
    <template #notice>
      <p v-if="!review && !loadError" class="text-muted">
        {{ t('packages.approval.loading') }}
      </p>
      <UAlert
        v-if="loadError"
        color="error"
        variant="subtle"
        :title="t('packages.approval.loadFailed')"
        :description="loadError"
      />
      <!-- An admin with neither second factor is told so before anything is asked (decision 0011 point 6). -->
      <UAlert
        v-if="review && !hasSecondFactor"
        color="error"
        variant="subtle"
        icon="i-lucide-key-round"
        :description="t('packages.approval.needsSecondFactor')"
        data-testid="plugin-approval-needs-second-factor"
      >
        <template #actions>
          <UButton
            to="/profile"
            color="neutral"
            variant="outline"
            size="sm"
            :label="t('packages.approval.accountPage')"
          />
        </template>
      </UAlert>
      <UAlert
        v-if="review && hasSecondFactor && review.problems.length"
        color="error"
        variant="subtle"
        :title="t('packages.approval.cannotApprove')"
        :description="review.problems.join(' ')"
        data-testid="plugin-approval-problems"
      />
    </template>

    <template #checks>
      <section v-if="review" class="flex flex-col gap-2" data-testid="plugin-approval-checks">
        <h3 class="font-medium text-highlighted">
          {{ t('packages.approval.checks') }}
        </h3>
        <p class="text-xs text-muted">
          {{ t('packages.approval.checksHelp') }}
        </p>
        <dl class="flex flex-col gap-2">
          <div>
            <dt class="text-muted">
              {{ t('packages.approval.imports') }}
            </dt>
            <dd v-if="review.checks.imports.length" class="flex flex-wrap gap-1">
              <span v-for="item in review.checks.imports" :key="item.module" class="inline-flex items-center gap-1">
                <code class="rounded bg-elevated px-1 text-xs">{{ item.module }}</code>
                <UBadge
                  v-if="item.risky"
                  color="warning"
                  variant="subtle"
                  size="sm"
                  :label="t('packages.approval.risky')"
                />
              </span>
            </dd>
            <dd v-else>
              {{ t('packages.approval.noImports') }}
            </dd>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('packages.approval.declared') }}
            </dt>
            <dd class="text-xs text-muted">
              {{ t('packages.approval.declaredHelp') }}
            </dd>
            <dd v-if="review.checks.declared.uses.length">
              {{ t('packages.approval.uses') }}: <code class="text-xs">{{ review.checks.declared.uses.join(', ') }}</code>
            </dd>
            <dd v-if="review.checks.declared.adminPlaces.length">
              {{ t('packages.approval.adminPlaces') }}: <code class="text-xs">{{ review.checks.declared.adminPlaces.join(', ') }}</code>
            </dd>
          </div>
          <div data-testid="plugin-approval-vulnerable">
            <dt class="text-muted">
              {{ t('packages.approval.vulnerable', { date: formatDate(review.advisoriesAsOf) }) }}
            </dt>
            <dd v-if="!review.checks.vulnerable">
              {{ t('packages.approval.vulnerableUnknown') }}
            </dd>
            <dd v-else-if="!review.checks.vulnerable.advisories.length">
              {{ t('packages.approval.vulnerableNone', { count: review.checks.vulnerable.bundled }) }}
            </dd>
            <template v-else>
              <dd v-for="item in review.checks.vulnerable.advisories" :key="`${item.bundled}:${item.id}`">
                <code class="text-xs">{{ item.bundled }}</code> {{ item.id }}: {{ item.summary }}
              </dd>
            </template>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('packages.approval.hosts') }}
            </dt>
            <dd>{{ review.checks.hosts.declared.length ? t('packages.approval.hostsDeclared', { hosts: review.checks.hosts.declared.join(', ') }) : t('packages.approval.hostsNone') }}</dd>
            <dd v-if="review.checks.hosts.undeclared.length">
              {{ t('packages.approval.hostsUndeclared', { hosts: review.checks.hosts.undeclared.join(', ') }) }}
            </dd>
          </div>
          <div>
            <dd v-if="review.checks.testEntries.length">
              {{ t('packages.approval.testEntries', { entries: review.checks.testEntries.join(', ') }) }}
            </dd>
            <dd>{{ review.checks.environmentReads ? t('packages.approval.environment', { count: review.checks.environmentReads }) : t('packages.approval.noEnvironment') }}</dd>
          </div>
          <div>
            <dt class="text-muted">
              {{ t('packages.approval.stylesheet') }}
            </dt>
            <dd>{{ review.checks.stylesheetScoped === null ? t('packages.approval.stylesheetNone') : review.checks.stylesheetScoped ? t('packages.approval.stylesheetScoped') : t('packages.approval.stylesheetUnscoped') }}</dd>
          </div>
        </dl>
        <UCheckboxGroup
          v-if="findingItems.length"
          v-model="acknowledged"
          :items="findingItems"
          :legend="t('packages.approval.acknowledgeTitle')"
          :description="t('packages.approval.acknowledgeHelp')"
          data-testid="plugin-approval-findings"
        />
        <p v-else class="text-muted">
          {{ t('packages.approval.noFindings') }}
        </p>
      </section>
    </template>

    <template #confirm>
      <section v-if="review" class="flex flex-col gap-2">
        <h3 class="font-medium text-highlighted">
          {{ t('packages.approval.reauthenticate') }}
        </h3>
        <p class="text-xs text-muted">
          {{ t('packages.approval.reauthenticateHelp') }}
        </p>
        <UFormField :label="t('packages.approval.password')" name="password">
          <UInput
            v-model="password"
            type="password"
            autocomplete="current-password"
            class="w-full"
            data-testid="plugin-approval-password"
          />
        </UFormField>
        <UFormField v-if="method === 'code'" :label="t('packages.approval.code')" name="code">
          <UInput
            v-model="code"
            autocomplete="one-time-code"
            class="w-full"
            data-testid="plugin-approval-code"
          />
        </UFormField>
        <p v-else class="text-muted">
          {{ t('packages.approval.passkey') }}
        </p>
        <UButton
          v-if="review.factors.twoFactor && review.factors.passkey"
          color="neutral"
          variant="link"
          class="self-start px-0"
          :label="method === 'code' ? t('packages.approval.usePasskey') : t('packages.approval.useCode')"
          @click="method = method === 'code' ? 'passkey' : 'code'"
        />
      </section>
    </template>
  </ModuleInstallModal>
</template>
