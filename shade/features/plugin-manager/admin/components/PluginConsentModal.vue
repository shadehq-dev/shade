<script setup lang="ts">
import type { PluginConsent } from '../../shared/untrusted'

/**
 * The consent for an untrusted plugin (decision 0008): generated from its capabilities declaration, in plain words,
 * with what changed since the installed version marked and a switch for each optional capability; then the hooks it
 * hears. The admin installs it by typing its name. It is installed switched off.
 */
const props = defineProps<{ file: unknown, consent: PluginConsent }>()
const emit = defineEmits<{ close: [], installed: [] }>()

const { t } = useI18n()
const toast = useToast()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const confirmText = ref('')
/** The optional capabilities switched on; an update starts from what was on. */
const optionalOn = ref<Record<string, boolean>>(Object.fromEntries(props.consent.consent.capabilities.filter(item => item.need === 'optional').map(item => [item.name, item.on])))

const { busy: busy, run: install } = useApiAction(async () => {
  const accepted = Object.fromEntries(Object.entries(optionalOn.value).map(([name, on]) => [name, { on }]))
  await $fetch('/api/plugins/uploads', { method: 'POST', body: { file: props.file, confirm: confirmText.value.trim(), accepted } })
  toast.add({ title: t('pluginManager.untrusted.installed', { name: props.consent.name }), color: 'success' })
  emit('installed')
}, { failed: 'pluginManager.untrusted.installFailed' })
</script>

<template>
  <UModal
    v-model:open="open"
    :dismissible="!busy"
    :close="!busy"
    :title="t(consent.installed ? 'pluginManager.untrusted.consent.updateTitle' : 'pluginManager.untrusted.consent.title', { name: consent.name })"
  >
    <template #body>
      <div class="flex flex-col gap-4 text-sm" data-testid="plugin-consent">
        <div>
          <p class="font-medium text-highlighted">
            {{ consent.name }} {{ consent.version }}
            <span v-if="consent.installed" class="font-normal text-muted">{{ t('pluginManager.untrusted.consent.from', { version: consent.installed.version }) }}</span>
          </p>
          <p class="text-muted">
            {{ consent.description }}
          </p>
          <p class="text-xs text-dimmed">
            {{ consent.author ? t('pluginManager.untrusted.consent.author', { author: consent.author }) : t('pluginManager.untrusted.consent.noAuthor') }}
          </p>
        </div>
        <!-- Who signed it (decision 0007): a signature says who made it, not what it may do. -->
        <UAlert
          v-if="consent.signature.status === 'trusted'"
          color="success"
          variant="subtle"
          icon="i-lucide-badge-check"
          :description="t('pluginManager.untrusted.consent.signed', { key: consent.signature.key ?? '' })"
          data-testid="plugin-consent-signature"
        />
        <UAlert
          v-else
          color="warning"
          variant="subtle"
          icon="i-lucide-shield-alert"
          :description="consent.signature.status === 'unknown' ? t('pluginManager.untrusted.consent.unknownKey', { key: consent.signature.key ?? '' }) : t('pluginManager.untrusted.consent.unchecked')"
          data-testid="plugin-consent-signature"
        />
        <UAlert
          v-if="consent.losesSignature"
          color="error"
          variant="subtle"
          icon="i-lucide-badge-alert"
          :description="t('pluginManager.untrusted.consent.losesSignature')"
        />
        <!-- Generated from its capabilities declaration (decision 0008): kv, routes, content, email, hosts, pages. -->
        <CapabilityConsentList
          v-model:on="optionalOn"
          :consent="consent.consent"
          :update="!!consent.installed"
          :previous-version="consent.installed?.version"
          test-prefix="plugin-consent"
        />
        <p v-if="consent.hooks.length" class="text-muted">
          {{ t('pluginManager.untrusted.consent.hooks') }}
        </p>
        <p class="text-muted">
          {{ t('pluginManager.untrusted.consent.never') }}
        </p>
        <UFormField :label="t('pluginManager.untrusted.confirmName', { name: consent.name })" name="confirm">
          <UInput
            v-model="confirmText"
            autocomplete="off"
            class="w-full"
            data-testid="plugin-consent-name"
          />
        </UFormField>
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
          :label="t(consent.installed ? 'pluginManager.untrusted.consent.update' : 'pluginManager.untrusted.consent.install')"
          :loading="busy"
          :disabled="confirmText.trim() !== consent.name || !!consent.consent.refused.length"
          @click="install"
        />
      </div>
    </template>
  </UModal>
</template>
