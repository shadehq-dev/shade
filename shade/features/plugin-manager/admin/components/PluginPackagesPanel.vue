<script setup lang="ts">
import { packageInstallConsent, type InstallConsent } from '../../shared/install'
import { MAX_PLUGIN_PACKAGE_BYTES, type InstalledPluginPackage, type PluginPackageSummary } from '../../shared/packages'
import type { UntrustedPluginSettingsInfo } from '../../shared/untrusted'

/**
 * Server packages of trusted plugins (decision 0007): signed by a key this instance trusts, they run like SHADE's own
 * plugins. A chosen package is checked by the API first and shown on the install screen (PluginInstallModal), where the
 * admin installs it by typing its name, agreeing to trust it and to what the screen lists. Installs, updates and
 * removals take effect after a restart, which this panel asks for.
 */

const emit = defineEmits<{ changed: [] }>()

const { t } = useI18n()
const toast = useToast()
const { data, refresh } = await useFetch<{ packages: InstalledPluginPackage[], restartPending: boolean }>('/api/plugins/packages', { default: () => ({ packages: [], restartPending: false }) })
const { data: settings } = await useFetch<UntrustedPluginSettingsInfo>('/api/plugins/untrusted/settings', { default: () => ({ allowUntrusted: false, trustedKeys: [] }) })

const input = ref<HTMLInputElement | null>(null)
const checking = ref(false)
const pending = ref<{ file: unknown, consent: InstallConsent } | null>(null)
const installing = ref(false)
const removing = ref<string | null>(null)

async function chosen(event: Event) {
  const picked = (event.target as HTMLInputElement).files?.[0]
  if (input.value) input.value.value = ''
  if (!picked) return
  if (picked.size > MAX_PLUGIN_PACKAGE_BYTES) {
    toast.add({ title: t('pluginManager.packages.tooLarge'), color: 'error' })
    return
  }
  let file: unknown
  try {
    file = JSON.parse(await picked.text())
  } catch {
    toast.add({ title: t('pluginManager.packages.notAPackage'), color: 'error' })
    return
  }
  checking.value = true
  try {
    const summary = await $fetch<PluginPackageSummary>('/api/plugins/packages/check', { method: 'POST', body: { file } })
    pending.value = { file, consent: packageInstallConsent(summary, 'package') }
  } catch (error) {
    toast.add({ title: t('pluginManager.packages.notAPackage'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    checking.value = false
  }
}

async function install(capabilities: Record<string, { on: boolean }>) {
  if (!pending.value) return
  installing.value = true
  try {
    // What the admin agreed to by typing its name: trusting it, each capability the screen listed, its uses.
    await $fetch('/api/plugins/packages', { method: 'POST', body: { file: pending.value.file, acceptTrusted: true, accepted: { capabilities, uses: pending.value.consent.uses } } })
    toast.add({ title: t('pluginManager.packages.installed', { name: pending.value.consent.name }), color: 'success' })
    pending.value = null
    await refresh()
    emit('changed')
  } catch (error) {
    toast.add({ title: t('pluginManager.packages.installFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    installing.value = false
  }
}

async function remove(name: string) {
  removing.value = name
  try {
    await $fetch(`/api/plugins/packages/${encodeURIComponent(name)}`, { method: 'DELETE' })
    toast.add({ title: t('pluginManager.packages.removed', { name }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('pluginManager.packages.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    removing.value = null
  }
}

const { busy: restarting, run: restart } = useApiAction(async () => {
  const { automatic } = await $fetch<{ automatic: boolean }>('/api/plugins/packages/restart', { method: 'POST' })
  toast.add(automatic
    ? { title: t('pluginManager.packages.restarting'), description: t('pluginManager.packages.restartingHelp'), color: 'success' }
    : { title: t('pluginManager.packages.restartByHand'), description: t('pluginManager.packages.restartByHandHelp'), color: 'warning' })
}, { failed: 'pluginManager.packages.restartFailed' })
</script>

<template>
  <section class="flex flex-col gap-3 rounded-xl p-4 ring ring-default" data-testid="plugin-packages">
    <div class="flex items-start gap-4">
      <div class="min-w-0 flex-1">
        <h2 class="font-semibold text-highlighted">
          {{ t('pluginManager.packages.title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('pluginManager.packages.help') }}
        </p>
      </div>
      <UButton
        icon="i-lucide-package-plus"
        :label="t('pluginManager.packages.install')"
        :loading="checking"
        :disabled="!settings.trustedKeys.length"
        data-testid="plugin-packages-install"
        @click="input?.click()"
      />
      <input
        ref="input"
        type="file"
        accept=".json,application/json"
        class="hidden"
        data-testid="plugin-packages-file"
        @change="chosen"
      >
    </div>

    <div v-if="!settings.trustedKeys.length" class="text-sm text-muted">
      <p>{{ t('pluginManager.packages.noKeys') }}</p>
      <TechnicalDetails>{{ t('pluginManager.packages.noKeysTechnical') }}</TechnicalDetails>
    </div>

    <UAlert
      v-if="data.restartPending"
      color="warning"
      variant="subtle"
      icon="i-lucide-refresh-cw"
      :title="t('pluginManager.packages.restartPending')"
      :description="t('pluginManager.packages.restartPendingHelp')"
      data-testid="plugin-packages-restart"
      :actions="[{ label: t('pluginManager.packages.restart'), loading: restarting, onClick: restart }]"
    />

    <ul v-if="data.packages.length" class="flex flex-col divide-y divide-default text-sm">
      <li
        v-for="item in data.packages"
        :key="item.name"
        class="flex items-center gap-3 py-2"
        :data-testid="`plugin-package-${item.name}`"
      >
        <div class="min-w-0 flex-1">
          <p class="font-medium text-highlighted">
            {{ item.name }} <span class="font-normal text-muted">{{ item.version }}</span>
          </p>
          <p v-if="item.signedBy" class="text-muted">
            {{ t('pluginManager.packages.signedBy', { key: item.signedBy }) }}
          </p>
          <!-- An approved package (decision 0007 point 6): who approved it and when, and whether it was revoked since. -->
          <p v-else-if="item.approval" class="text-muted" data-testid="plugin-package-approval">
            {{ item.approval.approvedBy ? t('pluginManager.packages.approvedBy', { name: item.approval.approvedBy, date: formatDate(item.approval.approvedAt) }) : t('pluginManager.packages.approvedByUnknown', { date: formatDate(item.approval.approvedAt) }) }}
            <UBadge
              v-if="item.approval.revoked"
              color="error"
              variant="outline"
              size="sm"
              :label="t('pluginManager.packages.revoked')"
            />
          </p>
          <!-- Left out at start: why in plain words, and the API's own details (English, as in its log). -->
          <p v-if="item.leftOut" class="mt-1 text-error" data-testid="plugin-package-left-out">
            {{ t(`pluginManager.packages.leftOutReason.${item.leftOut.reason}`) }}
            <span class="block text-xs text-muted">{{ item.leftOut.detail }}</span>
          </p>
        </div>
        <!-- Outlined when left out: red text on the subtle variant's tint is below 4.5:1 (WCAG 1.4.3). -->
        <UBadge
          :color="item.active ? 'success' : item.leftOut ? 'error' : 'warning'"
          :variant="item.leftOut ? 'outline' : 'subtle'"
          :label="item.active ? t('pluginManager.packages.active') : item.leftOut ? t('pluginManager.packages.leftOut') : t('pluginManager.packages.waiting')"
        />
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-trash-2"
          :aria-label="t('pluginManager.packages.remove', { name: item.name })"
          :title="t('pluginManager.packages.remove', { name: item.name })"
          :loading="removing === item.name"
          @click="remove(item.name)"
        />
      </li>
    </ul>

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
