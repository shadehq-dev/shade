<script setup lang="ts">
import { MAX_PLUGIN_FILE_BYTES, type PluginConsent, type UploadSettingsInfo } from '../../shared/uploads'

/**
 * Uploaded plugins (decision 0034): the admin's switch that allows them (off by default, with a warning) and the
 * upload. A chosen file is checked by the API first; what it asks for is shown in the consent dialog
 * (PluginConsentModal), where the admin installs it by typing its name. With uploads off, plugins signed with a key
 * this instance trusts can still be uploaded (decision 0040).
 */
const emit = defineEmits<{ installed: [] }>()

const { t } = useI18n()
const toast = useToast()
const { data: settings, refresh } = await useFetch<UploadSettingsInfo>('/api/plugin-catalog/uploads/settings', { default: () => ({ allowUploads: false, trustedKeys: [] }) })
const canUpload = computed(() => settings.value.allowUploads || settings.value.trustedKeys.length > 0)

const saving = ref(false)
const checking = ref(false)
const input = ref<HTMLInputElement | null>(null)
const pending = ref<{ file: unknown, consent: PluginConsent } | null>(null)

async function allow(allowUploads: boolean) {
  saving.value = true
  try {
    await $fetch('/api/plugin-catalog/uploads/settings', { method: 'PUT', body: { allowUploads } })
    await refresh()
  } catch (error) {
    toast.add({ title: t('plugins.uploads.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

async function chosen(event: Event) {
  const picked = (event.target as HTMLInputElement).files?.[0]
  if (input.value) input.value.value = ''
  if (!picked) return
  if (picked.size > MAX_PLUGIN_FILE_BYTES) {
    toast.add({ title: t('plugins.uploads.tooLarge'), color: 'error' })
    return
  }
  let file: unknown
  try {
    file = JSON.parse(await picked.text())
  } catch {
    toast.add({ title: t('plugins.uploads.notAPlugin'), color: 'error' })
    return
  }
  checking.value = true
  try {
    const consent = await $fetch<PluginConsent>('/api/plugin-catalog/uploads/check', { method: 'POST', body: { file } })
    pending.value = { file, consent }
  } catch (error) {
    toast.add({ title: t('plugins.uploads.notAPlugin'), description: apiErrorMessage(error), color: 'error' })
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
          {{ t('plugins.uploads.title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('plugins.uploads.help') }}
        </p>
      </div>
      <USwitch
        :model-value="settings.allowUploads"
        :loading="saving"
        :disabled="saving"
        :aria-label="t('plugins.uploads.allow')"
        @update:model-value="allow"
      />
    </div>
    <UAlert
      v-if="settings.allowUploads"
      color="warning"
      variant="subtle"
      icon="i-lucide-shield-alert"
      :title="t('plugins.uploads.warningTitle')"
      :description="t('plugins.uploads.warning')"
    />
    <p v-if="!settings.allowUploads && settings.trustedKeys.length" class="text-sm text-muted" data-testid="plugin-uploads-signed">
      {{ t('plugins.uploads.signedOnly', { keys: settings.trustedKeys.join(', ') }) }}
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
        :label="settings.allowUploads ? t('plugins.uploads.upload') : t('plugins.uploads.uploadSigned')"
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
