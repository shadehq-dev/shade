<script setup lang="ts">
import type { PluginTrustView } from '../../shared/trust'

/**
 * One plugin's trust (decision 0007), as SHADE worked it out, in plain words: "Trusted" or "Untrusted". The badge is a
 * button that opens a popover (on click or tap, so it works on touch too) with one sentence on what it means, and who
 * signed or approved it where that is known. The button's accessible label says the same.
 */
const props = defineProps<{ trust: PluginTrustView }>()

const { t } = useI18n()

const view = computed((): { label: string, color: 'success' | 'warning' | 'neutral' | 'info', meaning: string, detail: string | null, hash: string | null } => {
  const trust = props.trust
  if (trust.level === 'untrusted') {
    return {
      label: t('plugins.trust.badge.untrusted'),
      color: 'neutral',
      meaning: t('plugins.trust.badge.meaning.untrusted'),
      detail: trust.signedBy ? t('plugins.trust.badge.signedBy', { name: trust.signedBy }) : null,
      hash: null
    }
  }
  const label = t('plugins.trust.badge.trusted')
  if (trust.by === 'signature') {
    return { label, color: 'success', meaning: t('plugins.trust.badge.meaning.signature'), detail: t('plugins.trust.badge.signedBy', { name: trust.signedBy }), hash: null }
  }
  if (trust.by === 'approval') {
    // TODO: the approver's name rather than their id, with the approval flow (plugin platform design §5 item 2, §7.1
    // pull request 11); nothing is approved before it.
    return {
      label,
      color: 'warning',
      meaning: t('plugins.trust.badge.meaning.approval'),
      detail: t('plugins.trust.badge.approvedBy', { name: trust.approvedBy ?? '—', date: formatDate(trust.approvedAt) }),
      hash: trust.hash
    }
  }
  return { label, color: 'info', meaning: t('plugins.trust.badge.meaning.development'), detail: null, hash: null }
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
        <p v-if="view.hash" class="break-all text-xs text-muted">
          {{ t('plugins.trust.badge.hash', { hash: view.hash }) }}
        </p>
      </div>
    </template>
  </UPopover>
</template>
