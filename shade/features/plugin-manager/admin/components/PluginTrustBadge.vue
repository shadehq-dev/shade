<script setup lang="ts">
import type { PluginTrustView } from '../../shared/trust'

/**
 * One plugin's trust (decision 0007), as SHADE worked it out: signed (success), approved (warning, the hash in a
 * tooltip), untrusted (neutral, with who signed the sandbox package) or development (info). It replaces the earlier
 * "Untrusted" badge, so every plugin on the Plugins page carries one.
 */
const props = defineProps<{ trust: PluginTrustView }>()

const { t } = useI18n()

const badge = computed((): { label: string, color: 'success' | 'warning' | 'neutral' | 'info', hash?: string } => {
  const trust = props.trust
  if (trust.level === 'untrusted') {
    return { label: trust.signedBy ? t('plugins.trust.badge.untrustedSigned', { name: trust.signedBy }) : t('plugins.trust.badge.untrusted'), color: 'neutral' }
  }
  if (trust.by === 'signature') return { label: t('plugins.trust.badge.signed', { name: trust.signedBy }), color: 'success' }
  if (trust.by === 'approval') {
    // TODO: the approver's name rather than their id, with the approval flow (plugin platform design §5 item 2, §7.1
    // pull request 11); nothing is approved before it.
    return { label: t('plugins.trust.badge.approved', { name: trust.approvedBy ?? '—', date: formatDate(trust.approvedAt) }), color: 'warning', hash: trust.hash }
  }
  return { label: t('plugins.trust.badge.development'), color: 'info' }
})
</script>

<template>
  <UTooltip v-if="badge.hash" :text="t('plugins.trust.badge.hash', { hash: badge.hash })">
    <UBadge
      :label="badge.label"
      :color="badge.color"
      variant="subtle"
      data-testid="plugin-trust"
    />
  </UTooltip>
  <UBadge
    v-else
    :label="badge.label"
    :color="badge.color"
    variant="subtle"
    data-testid="plugin-trust"
  />
</template>
