<script setup lang="ts">
import { sandboxInstallConsent, type InstallConsent } from '../../shared/install'
import { MAX_SANDBOX_PACKAGE_BYTES, type PluginConsent, type UntrustedPluginSettingsInfo } from '../../shared/untrusted'

/**
 * Untrusted plugins (decision 0007): the admin's switch that allows them (off by default, with a warning) and the
 * upload of sandbox packages. A chosen file is checked by the API first; what it asks for is shown on the install
 * screen (PluginInstallModal), where the admin installs it by ticking that they read what it asks for. With untrusted plugins off, sandbox packages signed with a key
 * this instance trusts can still be uploaded (decision 0007).
 */
const emit = defineEmits<{ installed: [], changed: [] }>()

const { t } = useI18n()
const toast = useToast()
const { data: settings, refresh } = await useFetch<UntrustedPluginSettingsInfo>('/api/plugins/untrusted/settings', { default: () => ({ allowUntrusted: false, trustedKeys: [] }) })
const canUpload = computed(() => settings.value.allowUntrusted || settings.value.trustedKeys.length > 0)

const checking = ref(false)
const input = ref<HTMLInputElement | null>(null)
const pending = ref<{ file: unknown, consent: InstallConsent } | null>(null)

const { busy: saving, run: allow } = useApiAction(async (allowUntrusted: boolean) => {
  await $fetch('/api/plugins/untrusted/settings', { method: 'PUT', body: { allowUntrusted } })
  await refresh()
  // The instance's trust card says whether untrusted plugins are allowed.
  emit('changed')
}, { failed: 'pluginManager.untrusted.saveFailed' })

async function chosen(event: Event) {
  const picked = (event.target as HTMLInputElement).files?.[0]
  if (input.value) input.value.value = ''
  if (!picked) return
  if (picked.size > MAX_SANDBOX_PACKAGE_BYTES) {
    toast.add({ title: t('pluginManager.untrusted.tooLarge'), color: 'error' })
    return
  }
  let file: unknown
  try {
    file = JSON.parse(await picked.text())
  } catch {
    toast.add({ title: t('pluginManager.untrusted.notAPlugin'), color: 'error' })
    return
  }
  checking.value = true
  try {
    const consent = await $fetch<PluginConsent>('/api/plugins/untrusted/check', { method: 'POST', body: { file } })
    pending.value = { file, consent: sandboxInstallConsent(consent) }
  } catch (error) {
    toast.add({ title: t('pluginManager.untrusted.notAPlugin'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    checking.value = false
  }
}

/** Ticking the box agrees to its required capabilities; its optional ones are on as switched. It is installed switched off. */
const { busy: installing, run: install } = useApiAction(async (accepted: Record<string, { on: boolean }>) => {
  if (!pending.value) return
  const { file, consent } = pending.value
  await $fetch('/api/plugins/untrusted', { method: 'POST', body: { file, confirm: consent.name, accepted } })
  toast.add({ title: t('pluginManager.untrusted.installed', { name: consent.name }), color: 'success' })
  pending.value = null
  emit('installed')
}, { failed: 'pluginManager.untrusted.installFailed' })
</script>

<template>
  <section class="flex flex-col gap-3 rounded-md p-4 ring ring-default" data-testid="plugin-uploads">
    <div class="flex items-start gap-4">
      <div class="min-w-0 flex-1">
        <h2 class="font-semibold text-highlighted">
          {{ t('pluginManager.untrusted.title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('pluginManager.untrusted.help') }}
        </p>
      </div>
      <USwitch
        :model-value="settings.allowUntrusted"
        :loading="saving"
        :disabled="saving"
        :aria-label="t('pluginManager.untrusted.allow')"
        @update:model-value="allow"
      />
    </div>
    <UAlert
      v-if="settings.allowUntrusted"
      color="warning"
      variant="subtle"
      icon="i-lucide-shield-alert"
      :title="t('pluginManager.untrusted.warningTitle')"
      :description="t('pluginManager.untrusted.warning')"
    />
    <p v-if="!settings.allowUntrusted && settings.trustedKeys.length" class="text-sm text-muted" data-testid="plugin-uploads-signed">
      {{ t('pluginManager.untrusted.signedOnly', { keys: settings.trustedKeys.join(', ') }) }}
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
        :label="settings.allowUntrusted ? t('pluginManager.untrusted.upload') : t('pluginManager.untrusted.uploadSigned')"
        :loading="checking"
        @click="input?.click()"
      />
    </div>
    <PluginInstallModal
      v-if="pending"
      :consent="pending.consent"
      :name="pending.consent.name"
      :busy="installing"
      @close="pending = null"
      @confirm="install"
    />
  </section>
</template>
