<script setup lang="ts">
import { capabilityDescriptionKeys, type CapabilityConsent, type CapabilityConsentItem } from '../../shared/capabilities'

/**
 * The consent generated from a plugin's capabilities declaration (decision 0008), for both kinds of plugin: a trust
 * line, then each capability in plain words with its lines, what it keeps, what an update newly asks for (marked),
 * the sentence that refuses it, or why it is skipped. Each optional capability has a switch, off unless the admin
 * switches it on (`on`: name → whether it is on). Used by the server packages' consent and the untrusted plugins'.
 */
const props = defineProps<{ consent: CapabilityConsent, update: boolean, previousVersion?: string | null, testPrefix: string }>()
const on = defineModel<Record<string, boolean>>('on', { default: () => ({}) })

const { t } = useI18n()

/** What a capability keeps, in words (decision 0018). */
function dataWords(item: CapabilityConsentItem): string | null {
  if (!item.data) return null
  const personal = t(`pluginManager.capabilities.personal.${item.data.personal}`)
  const kept = item.data.retention ? `${personal}, ${t('pluginManager.capabilities.retention', { kind: item.data.retention })}` : personal
  return t('pluginManager.capabilities.keepsData', { purpose: item.data.purpose, personal: kept })
}

const isNew = (item: CapabilityConsentItem, line: string) => props.update && item.newLines.includes(line)
</script>

<template>
  <div class="flex flex-col gap-2" :data-testid="`${testPrefix}-capabilities`">
    <p class="font-medium text-highlighted">
      {{ t('pluginManager.capabilities.consentTitle') }}
    </p>
    <p class="text-xs text-muted" :data-testid="`${testPrefix}-trust`">
      {{ t(`pluginManager.capabilities.trust.${consent.trust}`) }}
    </p>
    <p v-if="update && consent.asksForMore && previousVersion" class="text-warning" :data-testid="`${testPrefix}-asks-more`">
      {{ t('pluginManager.capabilities.consentMore', { version: previousVersion }) }}
    </p>
    <UAlert
      v-if="consent.refused.length"
      color="error"
      variant="subtle"
      icon="i-lucide-octagon-x"
      :title="t('pluginManager.capabilities.refused')"
      :description="consent.refused.join(' ')"
      :data-testid="`${testPrefix}-refused`"
    />
    <p v-if="!consent.capabilities.length" class="text-muted">
      {{ t('pluginManager.capabilities.none') }}
    </p>
    <ul v-else class="flex list-disc flex-col gap-2 pl-5 text-muted">
      <li v-for="item in consent.capabilities" :key="item.name" :data-testid="`${testPrefix}-capability-${item.name}`">
        <span class="flex flex-wrap items-center gap-2">
          <span v-for="key in capabilityDescriptionKeys(item.name, item.lines)" :key="key">{{ t(key) }}</span>
          <code class="rounded bg-elevated px-1 text-xs text-default">{{ item.name }}</code>
          <UBadge
            v-if="item.need === 'optional'"
            color="neutral"
            variant="outline"
            size="sm"
            :label="t('pluginManager.capabilities.optional')"
          />
          <UBadge
            v-if="update && item.asksAgain && !item.lines.length"
            color="warning"
            variant="subtle"
            size="sm"
            :label="t('pluginManager.capabilities.new')"
          />
          <USwitch
            v-if="item.need === 'optional' && !item.skipped && !item.refusal"
            v-model="on[item.name]"
            :aria-label="t('pluginManager.capabilities.switchLabel', { name: item.name })"
            :data-testid="`${testPrefix}-switch-${item.name}`"
          />
        </span>
        <span v-if="item.lines.length" class="mt-1 flex flex-wrap gap-1">
          <span v-for="line in item.lines" :key="line" class="inline-flex items-center gap-1">
            <code class="rounded bg-elevated px-1 text-xs text-default">{{ line }}</code>
            <UBadge
              v-if="isNew(item, line)"
              color="warning"
              variant="subtle"
              size="sm"
              :label="t('pluginManager.capabilities.new')"
            />
          </span>
        </span>
        <span v-if="item.words.length" class="mt-1 block text-xs">{{ item.words.join(' · ') }}</span>
        <span v-if="dataWords(item)" class="mt-1 block text-xs">{{ dataWords(item) }}</span>
        <span v-if="item.need === 'optional' && !item.skipped && !item.refusal" class="mt-1 block text-xs">{{ t('pluginManager.capabilities.optionalHelp') }}</span>
        <span v-if="item.skipped" class="mt-1 block text-xs">{{ t('pluginManager.capabilities.skippedBefore', { reason: t(`pluginManager.capabilities.reason.${item.skipped}`) }) }}</span>
        <span v-if="item.refusal" class="mt-1 block text-xs text-error">{{ item.refusal }}</span>
      </li>
    </ul>
  </div>
</template>
