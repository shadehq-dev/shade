<script setup lang="ts">
import type { TrustInfo } from '../../shared/trust'

/**
 * The instance's trust (decision 0007), a card at the top of the Plugins page. First what trusted and untrusted mean,
 * in plain words; then what runs (how many of each kind) and whether untrusted plugins are allowed. The keys this
 * instance trusts (names and the first 8 characters of each key's SHA-256, never the key), approvals and development
 * folders are technical: they sit in a section that is closed until opened, for checking who signed a plugin or why
 * one isn't trusted, with each approved package's hash, who approved it and when (`TrustInfo.approved`, while approvals
 * are on). The page fetches it (`GET /api/plugins/trust`, `plugins.read`).
 */
defineProps<{ trust: TrustInfo }>()

const { t } = useI18n()
const open = ref(false)
</script>

<template>
  <UPageCard :title="t('pluginManager.trust.title')" variant="subtle" data-testid="instance-trust">
    <div class="flex flex-col gap-3 text-sm">
      <p class="text-muted" data-testid="instance-trust-summary">
        {{ t('pluginManager.trust.summary') }}
      </p>
      <div class="flex flex-col gap-1">
        <p data-testid="instance-trust-counts">
          {{ t('pluginManager.trust.running', { trusted: trust.counts.trusted, untrusted: trust.counts.untrusted }) }}
        </p>
        <p data-testid="instance-trust-untrusted">
          {{ trust.untrustedAllowed ? t('pluginManager.trust.untrustedAllowed') : t('pluginManager.trust.untrustedNotAllowed') }}
        </p>
      </div>
      <UCollapsible v-model:open="open" data-testid="instance-trust-technical">
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          class="-ms-2.5"
          trailing-icon="i-lucide-chevron-down"
          :label="t('pluginManager.trust.technical.title')"
        />
        <template #content>
          <div class="flex flex-col gap-3 pt-2">
            <p class="text-xs text-muted">
              {{ t('pluginManager.trust.technical.help') }}
            </p>
            <dl class="grid gap-3 sm:grid-cols-2">
              <div data-testid="instance-trust-keys">
                <dt class="text-muted">
                  {{ t('pluginManager.trust.technical.keys') }}
                </dt>
                <dd v-if="trust.keys.length">
                  <span v-for="key in trust.keys" :key="key.name" class="block">
                    {{ key.name }} <code class="text-muted" :title="t('pluginManager.trust.technical.fingerprint')">{{ key.fingerprint }}</code>
                  </span>
                </dd>
                <dd v-else class="text-muted">
                  {{ t('pluginManager.trust.technical.noKeys') }}
                </dd>
              </div>
              <div data-testid="instance-trust-approvals">
                <dt class="text-muted">
                  {{ t('pluginManager.trust.technical.approvals') }}
                </dt>
                <dd class="flex flex-col items-start gap-1">
                  <UBadge
                    :label="trust.approvalsOn ? t('pluginManager.trust.technical.approvalsOn') : t('pluginManager.trust.technical.approvalsOff')"
                    :color="trust.approvalsOn ? 'success' : 'neutral'"
                    variant="subtle"
                  />
                  <span v-if="!trust.approvalsOn" class="text-xs text-muted">{{ t('pluginManager.trust.technical.approvalsOffHelp') }}</span>
                </dd>
              </div>
              <div data-testid="instance-trust-development">
                <dt class="text-muted">
                  {{ t('pluginManager.trust.technical.development') }}
                </dt>
                <dd>{{ trust.development ? t('pluginManager.trust.technical.developmentOn') : t('pluginManager.trust.technical.developmentOff') }}</dd>
              </div>
              <div v-if="trust.approved.length" class="sm:col-span-2" data-testid="instance-trust-hashes">
                <dt class="text-muted">
                  {{ t('pluginManager.trust.technical.hashes') }}
                </dt>
                <dd v-for="item in trust.approved" :key="item.id" class="break-all">
                  {{ item.approvedBy ? t('pluginManager.trust.technical.approvedItem', { name: item.name, version: item.version, by: item.approvedBy, date: formatDate(item.approvedAt) }) : t('pluginManager.trust.technical.approvedItemUnknown', { name: item.name, version: item.version, date: formatDate(item.approvedAt) }) }}
                  <code class="block text-muted" :title="t('pluginManager.trust.technical.hash')">{{ item.hash }}</code>
                </dd>
              </div>
            </dl>
          </div>
        </template>
      </UCollapsible>
    </div>
  </UPageCard>
</template>
