<script setup lang="ts">
import type { PluginTrustView } from '../../shared/trust'

/**
 * One plugin's trust (decision 0007), as SHADE worked it out, in plain words: "Trusted" or "Untrusted". The badge is a
 * button that opens a popover (on click or tap, so it works on touch too) with one sentence on what it means, and who
 * signed or approved it where that is known. The button's accessible label says the same. An approved package's hash
 * is in the trust card's technical details, not here.
 */
const props = defineProps<{ trust: PluginTrustView }>()

const { t } = useI18n()

const view = computed((): { label: string, color: 'success' | 'warning' | 'neutral' | 'info', meaning: string, detail: string | null } => {
  const trust = props.trust
  if (trust.level === 'untrusted') {
    return {
      label: t('pluginManager.trust.badge.untrusted'),
      color: 'neutral',
      meaning: t('pluginManager.trust.badge.meaning.untrusted'),
      detail: trust.signedBy ? t('pluginManager.trust.badge.signedBy', { name: trust.signedBy }) : null
    }
  }
  const label = t('pluginManager.trust.badge.trusted')
  if (trust.by === 'signature') {
    return { label, color: 'success', meaning: t('pluginManager.trust.badge.meaning.signature'), detail: t('pluginManager.trust.badge.signedBy', { name: trust.signedBy }) }
  }
  if (trust.by === 'approval') {
    // Who approved it, by name, and when (decision 0007 point 6); the hash is in the trust card's technical details.
    return {
      label,
      color: 'warning',
      meaning: t('pluginManager.trust.badge.meaning.approval'),
      detail: trust.approvedBy
        ? t('pluginManager.trust.badge.approvedBy', { name: trust.approvedBy, date: formatDate(trust.approvedAt) })
        : t('pluginManager.trust.badge.approvedByUnknown', { date: formatDate(trust.approvedAt) })
    }
  }
  return { label, color: 'info', meaning: t('pluginManager.trust.badge.meaning.development'), detail: null }
})
</script>

<template>
  <UPopover>
    <button
      type="button"
      class="inline-flex rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      :aria-label="`${view.label}: ${view.meaning}`"
      data-testid="plugin-trust"
    >
      <UBadge :label="view.label" :color="view.color" variant="subtle" />
    </button>
    <template #content>
      <div class="flex max-w-72 flex-col gap-1 p-3 text-sm" data-testid="plugin-trust-meaning">
        <p>{{ view.meaning }}</p>
        <p v-if="view.detail" class="text-muted">
          {{ view.detail }}
        </p>
      </div>
    </template>
  </UPopover>
</template>
