<script setup lang="ts">
import type { TrustInfo } from '../../shared/trust'

/**
 * The instance's trust (decision 0007), a card at the top of the Plugins page: the keys it trusts (names and the first
 * 8 characters of each key's SHA-256, never the key), whether approvals are on, whether untrusted plugins are allowed,
 * and how many plugins of each kind run. The page fetches it (`GET /api/plugins/trust`, `plugins.read`) and shows the
 * compact indicator in its bar.
 */
defineProps<{ trust: TrustInfo }>()

const { t } = useI18n()
</script>

<template>
  <UPageCard
    :title="t('plugins.trust.title')"
    :description="t('plugins.trust.description')"
    variant="subtle"
    data-testid="instance-trust"
  >
    <dl class="grid gap-3 text-sm sm:grid-cols-2">
      <div data-testid="instance-trust-keys">
        <dt class="text-muted">
          {{ t('plugins.trust.keys') }}
        </dt>
        <dd v-if="trust.keys.length">
          <span v-for="key in trust.keys" :key="key.name" class="block">
            {{ key.name }} <code class="text-muted" :title="t('plugins.trust.fingerprint')">{{ key.fingerprint }}</code>
          </span>
        </dd>
        <dd v-else class="text-muted">
          {{ t('plugins.trust.noKeys') }}
        </dd>
      </div>
      <div data-testid="instance-trust-approvals">
        <dt class="text-muted">
          {{ t('plugins.trust.approvals') }}
        </dt>
        <dd class="flex flex-col items-start gap-1">
          <UBadge
            :label="trust.approvalsOn ? t('plugins.trust.approvalsOn') : t('plugins.trust.approvalsOff')"
            :color="trust.approvalsOn ? 'success' : 'neutral'"
            variant="subtle"
          />
          <span v-if="!trust.approvalsOn" class="text-xs text-muted">{{ t('plugins.trust.approvalsOffHelp') }}</span>
        </dd>
      </div>
      <div data-testid="instance-trust-untrusted">
        <dt class="text-muted">
          {{ t('plugins.trust.untrusted') }}
        </dt>
        <dd>{{ trust.untrustedAllowed ? t('plugins.trust.allowed') : t('plugins.trust.notAllowed') }}</dd>
      </div>
      <div data-testid="instance-trust-counts">
        <dt class="text-muted">
          {{ t('plugins.trust.countsTitle') }}
        </dt>
        <dd>{{ t('plugins.trust.counts', { trusted: trust.counts.trusted, untrusted: trust.counts.untrusted }) }}</dd>
      </div>
    </dl>
  </UPageCard>
</template>
