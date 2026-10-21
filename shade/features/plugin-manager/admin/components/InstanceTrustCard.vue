<script setup lang="ts">
import type { TrustInfo } from '../../shared/trust'

/**
 * The instance's trust indicator (decision 0007), a card at the top of the Plugins page: the trusted keys (names and
 * fingerprints), whether approvals are on, whether untrusted plugins are allowed, and how many plugins of each kind.
 * Scaffold (plugin platform, Phase 3): markup only, not mounted yet.
 */
const { t } = useI18n()

// TODO(Dimitri): `useFetch<TrustInfo>('/api/plugins/trust')` (`plugins.read`) once the route exists (plugin platform
// design §5 item 1); the compact badge in the navbar's #right slot reads `indicator`.
const trust = ref<TrustInfo | null>(null)

const indicator = computed(() => {
  if (!trust.value) return null
  if (trust.value.development) return t('plugins.trust.indicator.development')
  return trust.value.approvalsOn ? t('plugins.trust.indicator.signedAndApproved') : t('plugins.trust.indicator.signedOnly')
})
</script>

<template>
  <UPageCard :title="t('plugins.trust.title')" :description="t('plugins.trust.description')" variant="subtle">
    <template v-if="trust">
      <UBadge
        v-if="indicator"
        :label="indicator"
        color="neutral"
        variant="subtle"
        class="self-start"
      />
      <dl class="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt class="text-muted">
            {{ t('plugins.trust.keys') }}
          </dt>
          <dd v-if="trust.keys.length">
            <span v-for="key in trust.keys" :key="key.name" class="block">
              {{ key.name }} <code class="text-muted">{{ key.fingerprint }}</code>
            </span>
          </dd>
          <dd v-else class="text-muted">
            {{ t('plugins.trust.noKeys') }}
          </dd>
        </div>
        <div>
          <dt class="text-muted">
            {{ t('plugins.trust.approvals') }}
          </dt>
          <dd>
            <UBadge
              :label="trust.approvalsOn ? t('plugins.trust.approvalsOn') : t('plugins.trust.approvalsOff')"
              :color="trust.approvalsOn ? 'success' : 'neutral'"
              variant="subtle"
            />
          </dd>
        </div>
        <div>
          <dt class="text-muted">
            {{ t('plugins.trust.untrusted') }}
          </dt>
          <dd>{{ trust.untrustedAllowed ? t('plugins.trust.allowed') : t('plugins.trust.notAllowed') }}</dd>
        </div>
        <div>
          <dt class="text-muted">
            {{ t('plugins.trust.countsTitle') }}
          </dt>
          <dd>{{ t('plugins.trust.counts', { trusted: trust.counts.trusted, untrusted: trust.counts.untrusted }) }}</dd>
        </div>
      </dl>
    </template>
  </UPageCard>
</template>
