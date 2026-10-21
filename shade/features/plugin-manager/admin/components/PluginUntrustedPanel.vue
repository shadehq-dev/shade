<script setup lang="ts">
import { MAX_SANDBOX_PACKAGE_BYTES, type PluginConsent, type UntrustedPluginSettingsInfo } from '../../shared/untrusted'

/**
 * Untrusted plugins (decision 0007): the admin's switch that allows them (off by default, with a warning) and the
 * upload of sandbox packages. A chosen file is checked by the API first; what it asks for is shown in the consent dialog
 * (PluginConsentModal), where the admin installs it by typing its name. With untrusted plugins off, sandbox packages signed with a key
 * this instance trusts can still be uploaded (decision 0007).
 */
const emit = defineEmits<{ installed: [], changed: [] }>()

const { t } = useI18n()
const toast = useToast()
const { data: settings, refresh } = await useFetch<UntrustedPluginSettingsInfo>('/api/plugins/uploads/settings', { default: () => ({ allowUntrusted: false, trustedKeys: [] }) })
const canUpload = computed(() => settings.value.allowUntrusted || settings.value.trustedKeys.length > 0)

const saving = ref(false)
const checking = ref(false)
const input = ref<HTMLInputElement | null>(null)
const pending = ref<{ file: unknown, consent: PluginConsent } | null>(null)

async function allow(allowUntrusted: boolean) {
  saving.value = true
  try {
    await $fetch('/api/plugins/uploads/settings', { method: 'PUT', body: { allowUntrusted } })
    await refresh()
    // The instance's trust card says whether untrusted plugins are allowed.
    emit('changed')
  } catch (error) {
    toast.add({ title: t('plugins.untrusted.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

async function chosen(event: Event) {
  const picked = (event.target as HTMLInputElement).files?.[0]
  if (input.value) input.value.value = ''
  if (!picked) return
  if (picked.size > MAX_SANDBOX_PACKAGE_BYTES) {
    toast.add({ title: t('plugins.untrusted.tooLarge'), color: 'error' })
    return
  }
  let file: unknown
  try {
    file = JSON.parse(await picked.text())
  } catch {
    toast.add({ title: t('plugins.untrusted.notAPlugin'), color: 'error' })
    return
  }
  checking.value = true
  try {
    const consent = await $fetch<PluginConsent>('/api/plugins/uploads/check', { method: 'POST', body: { file } })
    pending.value = { file, consent }
  } catch (error) {
    toast.add({ title: t('plugins.untrusted.notAPlugin'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    checking.value = false
  }
}

function onInstalled() {
  pending.value = null
  emit('installed')
}
</script>

<template>
  <section class="flex flex-col gap-3 rounded-md p-4 ring ring-default" data-testid="plugin-uploads">
    <div class="flex items-start gap-4">
      <div class="min-w-0 flex-1">
        <h2 class="font-semibold text-highlighted">
          {{ t('plugins.untrusted.title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('plugins.untrusted.help') }}
        </p>
      </div>
      <USwitch
        :model-value="settings.allowUntrusted"
        :loading="saving"
        :disabled="saving"
        :aria-label="t('plugins.untrusted.allow')"
        @update:model-value="allow"
      />
    </div>
    <UAlert
      v-if="settings.allowUntrusted"
      color="warning"
      variant="subtle"
      icon="i-lucide-shield-alert"
      :title="t('plugins.untrusted.warningTitle')"
      :description="t('plugins.untrusted.warning')"
    />
    <p v-if="!settings.allowUntrusted && settings.trustedKeys.length" class="text-sm text-muted" data-testid="plugin-uploads-signed">
      {{ t('plugins.untrusted.signedOnly', { keys: settings.trustedKeys.join(', ') }) }}
    </p>
    <div v-if="canUpload">
      <input
        ref="input"
        type="file"
        accept=".json,application/json"
        class="hidden"
        data-testid="plugin-upload-input"
        @change="chosen"
      >
      <UButton
        icon="i-lucide-upload"
        :label="settings.allowUntrusted ? t('plugins.untrusted.upload') : t('plugins.untrusted.uploadSigned')"
        :loading="checking"
        @click="input?.click()"
      />
    </div>
    <PluginConsentModal
      v-if="pending"
      :file="pending.file"
      :consent="pending.consent"
      @close="pending = null"
      @installed="onInstalled"
    />
  </section>
</template>
