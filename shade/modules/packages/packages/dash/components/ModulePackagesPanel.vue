<script setup lang="ts">
import { MAX_PACKAGES_AT_ONCE } from '../../shared/capabilities'
import { packageInstallConsent, type InstallConsent } from '../../shared/install'
import { MAX_PLUGIN_PACKAGE_BYTES, type InstalledModulePackage, type KeptPackageSwitch, type ModulePackageSummary } from '../../shared/packages'
import type { UntrustedModuleSettingsInfo } from '../../shared/untrusted'

/**
 * Server packages of trusted modules (decision 0011): signed by a key this instance trusts, they run like SHADE's own
 * modules. Chosen packages (up to five at once, batch UP2) are checked by the API together and shown on the install
 * screen one after another (ModuleInstallModal), where the admin agrees to each by typing its name; they are installed
 * together after the last. A package made for a later SHADE is staged until that SHADE starts. Installs, updates,
 * removals and switching to a module's kept version take effect after a restart, which this panel asks for.
 */

const emit = defineEmits<{ changed: [] }>()

const { t } = useI18n()
const toast = useToast()
const confirmModal = useConfirm()
const { data, refresh } = await useFetch<{ packages: InstalledModulePackage[], restartPending: boolean }>('/api/packages/server', { default: () => ({ packages: [], restartPending: false }) })
const { data: settings } = await useFetch<UntrustedModuleSettingsInfo>('/api/packages/untrusted/settings', { default: () => ({ allowUntrusted: false, trustedKeys: [] }) })

const input = ref<HTMLInputElement | null>(null)
const checking = ref(false)
/** The packages chosen, their consent screens, the one shown (`at`) and what was agreed to for those before it. */
const pending = ref<{ files: TransportUpload[], consents: InstallConsent[], at: number, accepted: { capabilities: Record<string, { on: boolean }>, uses: string[] }[] } | null>(null)
const shown = computed(() => pending.value?.consents[pending.value.at] ?? null)
const installing = ref(false)
const removing = ref<string | null>(null)

/** A chosen file read as a transport package: `{ manifest, files: { path: base64 } }`, or a toast saying why not. */
interface TransportUpload {
  file: unknown
  files: Record<string, string>
}

async function readFiles(picked: File[]): Promise<TransportUpload[] | null> {
  if (picked.length > MAX_PACKAGES_AT_ONCE) {
    toast.add({ title: t('packages.packages.tooMany', { count: MAX_PACKAGES_AT_ONCE }), color: 'error' })
    return null
  }
  if (picked.some(file => file.size > MAX_PLUGIN_PACKAGE_BYTES)) {
    toast.add({ title: t('packages.packages.tooLarge'), color: 'error' })
    return null
  }
  try {
    return await Promise.all(picked.map(async (file) => {
      const parsed = JSON.parse(await file.text()) as Record<string, unknown>
      // Format 3 transport: `{ manifest, files: { path: base64 } }`. The API expects `{ file, files }`.
      if (parsed.manifest && typeof parsed.files === 'object' && parsed.files !== null) {
        return { file: parsed.manifest, files: parsed.files as Record<string, string> }
      }
      throw new Error('not a transport package')
    }))
  } catch {
    toast.add({ title: t('packages.packages.notAPackage'), color: 'error' })
    return null
  }
}

async function chosen(event: Event) {
  const picked = [...(event.target as HTMLInputElement).files ?? []]
  if (input.value) input.value.value = ''
  if (!picked.length) return
  const uploads = await readFiles(picked)
  if (!uploads) return
  checking.value = true
  try {
    const summaries = await $fetch<ModulePackageSummary[]>('/api/packages/server/batch/check', {
      method: 'POST',
      body: { files: uploads.map(upload => ({ file: upload.file, files: upload.files })) }
    })
    pending.value = { files: uploads, consents: summaries.map(summary => packageInstallConsent(summary, 'package')), at: 0, accepted: [] }
  } catch (error) {
    toast.add({ title: t('packages.packages.notAPackage'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    checking.value = false
  }
}

/** One package agreed to: on to the next, or, after the last, all installed together. */
async function agreed(capabilities: Record<string, { on: boolean }>) {
  const batch = pending.value
  if (!batch || !shown.value) return
  // What the admin agreed to by typing its name: trusting it, each capability the screen listed, its uses.
  batch.accepted[batch.at] = { capabilities, uses: shown.value.uses }
  if (batch.at < batch.consents.length - 1) {
    batch.at += 1
    return
  }
  installing.value = true
  try {
    await $fetch('/api/packages/server/batch', {
      method: 'POST',
      body: {
        acceptTrusted: true,
        packages: batch.files.map((upload, at) => ({ file: upload.file, files: upload.files, accepted: batch.accepted[at] }))
      }
    })
    toast.add({ title: batch.consents.length === 1 ? t('packages.packages.installed', { name: batch.consents[0]!.name }) : t('packages.packages.installedMany', { count: batch.consents.length }), color: 'success' })
    pending.value = null
    await refresh()
    emit('changed')
  } catch (error) {
    toast.add({ title: t('packages.packages.installFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    installing.value = false
  }
}

async function remove(name: string) {
  removing.value = name
  try {
    await $fetch(`/api/packages/server/${encodeURIComponent(name)}`, { method: 'DELETE' })
    toast.add({ title: t('packages.packages.removed', { name }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('packages.packages.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    removing.value = null
  }
}

/** A module's kept version (batch UP2): its states restored after a yes, or its consent screen when they can't be. */
const switching = ref<string | null>(null)
const keptConsent = ref<{ name: string, consent: InstallConsent } | null>(null)
async function sendSwitch(name: string, accepted?: { capabilities: Record<string, { on: boolean }>, uses: string[] }) {
  const view = await $fetch<KeptPackageSwitch>(`/api/packages/server/${encodeURIComponent(name)}/kept`, { method: 'POST', body: accepted ? { accepted } : {} })
  toast.add({ title: t('packages.packages.kept.switched', { name, version: view.version }), color: 'success' })
  keptConsent.value = null
  await refresh()
}
async function switchKept(item: InstalledModulePackage) {
  switching.value = item.name
  try {
    const view = await $fetch<KeptPackageSwitch>(`/api/packages/server/${encodeURIComponent(item.name)}/kept`)
    if (view.problem) {
      toast.add({ title: t('packages.packages.kept.cantTitle', { version: view.version }), description: view.problem, color: 'error' })
      return
    }
    if (!view.restores && view.summary) {
      keptConsent.value = { name: item.name, consent: packageInstallConsent(view.summary, 'package') }
      return
    }
    const yes = await confirmModal({
      title: t(view.direction === 'back' ? 'packages.packages.kept.confirmBack' : 'packages.packages.kept.confirmForward', { name: item.name, version: view.version }),
      description: t('packages.packages.kept.confirmHelp'),
      confirmLabel: t(view.direction === 'back' ? 'packages.packages.goBack' : 'packages.packages.goForward', { version: view.version })
    })
    if (yes) await sendSwitch(item.name)
  } catch (error) {
    toast.add({ title: t('packages.packages.kept.failed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    switching.value = null
  }
}
async function switchWithConsent(capabilities: Record<string, { on: boolean }>) {
  const chosenSwitch = keptConsent.value
  if (!chosenSwitch) return
  switching.value = chosenSwitch.name
  try {
    await sendSwitch(chosenSwitch.name, { capabilities, uses: chosenSwitch.consent.uses })
  } catch (error) {
    toast.add({ title: t('packages.packages.kept.failed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    switching.value = null
  }
}

/** The restart is under way: the progress view follows it and reloads the admin. */
const following = ref(false)
const { busy: restarting, run: restart } = useApiAction(async () => {
  const { automatic } = await $fetch<{ automatic: boolean }>('/api/packages/server/restart', { method: 'POST' })
  if (automatic) following.value = true
  else toast.add({ title: t('packages.packages.restartByHand'), description: t('packages.packages.restartByHandHelp'), color: 'warning' })
}, { failed: 'packages.packages.restartFailed' })
</script>

<template>
  <section class="flex flex-col gap-3 rounded-xl p-4 ring ring-default" data-testid="module-packages">
    <div class="flex items-start gap-4">
      <div class="min-w-0 flex-1">
        <h2 class="font-semibold text-highlighted">
          {{ t('packages.packages.title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('packages.packages.help') }}
        </p>
      </div>
      <UButton
        icon="i-lucide-package-plus"
        :label="t('packages.packages.install')"
        :loading="checking"
        :disabled="!settings.trustedKeys.length"
        data-testid="module-packages-install"
        @click="input?.click()"
      />
      <input
        ref="input"
        type="file"
        multiple
        accept=".shade-module.json,.json,application/json"
        class="hidden"
        data-testid="module-packages-file"
        @change="chosen"
      >
    </div>

    <div v-if="!settings.trustedKeys.length" class="text-sm text-muted">
      <p>{{ t('packages.packages.noKeys') }}</p>
      <TechnicalDetails>{{ t('packages.packages.noKeysTechnical') }}</TechnicalDetails>
    </div>

    <UAlert
      v-if="data.restartPending"
      color="warning"
      variant="subtle"
      icon="i-lucide-refresh-cw"
      :title="t('packages.packages.restartPending')"
      :description="t('packages.packages.restartPendingHelp')"
      data-testid="module-packages-restart"
      :actions="[{ label: t('packages.packages.restart'), loading: restarting, onClick: restart }]"
    />

    <RestartProgress v-model:open="following" />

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
          <!-- The signer it was installed under (decision 0019 point 6.1): "Official" for a release key of the image. -->
          <p v-if="item.signer === 'official'" class="text-muted" data-testid="plugin-package-signer">
            {{ t('packages.packages.official', { key: item.signedBy ?? '' }) }}
          </p>
          <p v-else-if="item.signedBy" class="text-muted">
            {{ t('packages.packages.signedBy', { key: item.signedBy }) }}
          </p>
          <!-- An approved package (decision 0011 point 6): who approved it and when, and whether it was revoked since. -->
          <p v-else-if="item.approval" class="text-muted" data-testid="plugin-package-approval">
            {{ item.approval.approvedBy ? t('packages.packages.approvedBy', { name: item.approval.approvedBy, date: formatDate(item.approval.approvedAt) }) : t('packages.packages.approvedByUnknown', { date: formatDate(item.approval.approvedAt) }) }}
            <UBadge
              v-if="item.approval.revoked"
              color="error"
              variant="outline"
              size="sm"
              :label="t('packages.packages.revoked')"
            />
          </p>
          <!-- A version made for a later SHADE (batch UP2): it switches in when SHADE starts on a version it fits. -->
          <p v-if="item.staged" class="text-muted" data-testid="plugin-package-staged">
            {{ t('packages.packages.staged', { version: item.staged.version, range: item.staged.shade }) }}
          </p>
          <!-- Left out at start: why in plain words, and the API's own details (English, as in its log). -->
          <p v-if="item.leftOut" class="mt-1 text-error" data-testid="plugin-package-left-out">
            {{ t(`packages.packages.leftOutReason.${item.leftOut.reason}`) }}
            <span class="block text-xs text-muted">{{ item.leftOut.detail }}</span>
          </p>
        </div>
        <!-- Outlined when left out: red text on the subtle variant's tint is below 4.5:1 (WCAG 1.4.3). -->
        <UBadge
          :color="item.active ? 'success' : item.leftOut ? 'error' : 'warning'"
          :variant="item.leftOut ? 'outline' : 'subtle'"
          :label="item.active ? t('packages.packages.active') : item.leftOut ? t('packages.packages.leftOut') : t('packages.packages.waiting')"
        />
        <!-- The version kept from before the last update or switch (batch UP2); why not, when the rule refuses it. -->
        <UButton
          v-if="item.kept"
          color="neutral"
          variant="outline"
          size="sm"
          :icon="item.kept.direction === 'back' ? 'i-lucide-undo-2' : 'i-lucide-redo-2'"
          :label="t(item.kept.direction === 'back' ? 'packages.packages.goBack' : 'packages.packages.goForward', { version: item.kept.version })"
          :title="item.kept.problem ?? undefined"
          :disabled="!!item.kept.problem"
          :loading="switching === item.name"
          data-testid="plugin-package-kept"
          @click="switchKept(item)"
        />
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-trash-2"
          :aria-label="t('packages.packages.remove', { name: item.name })"
          :title="t('packages.packages.remove', { name: item.name })"
          :loading="removing === item.name"
          @click="remove(item.name)"
        />
      </li>
    </ul>

    <ModuleInstallModal
      v-if="pending && shown"
      :key="pending.at"
      :consent="shown"
      :name="shown.name"
      :busy="installing"
      :step="pending.consents.length > 1 ? { at: pending.at + 1, of: pending.consents.length } : null"
      @close="pending = null"
      @confirm="agreed"
    />
    <ModuleInstallModal
      v-if="keptConsent"
      :consent="keptConsent.consent"
      :name="keptConsent.name"
      :busy="switching === keptConsent.name"
      @close="keptConsent = null"
      @confirm="switchWithConsent"
    />
  </section>
</template>
