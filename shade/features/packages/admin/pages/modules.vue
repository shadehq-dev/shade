<script setup lang="ts">
import type { ModuleHealth, OutsideService } from '../../../../modules/operations/health/shared'
import type { InstalledModuleHealth } from '../../shared/health'
import type { OutboundCalls } from '../../shared/outbound'
import type { ModuleBackupSummary, InstalledModuleInfo } from '../../shared/modules'
import type { ProcessStatusView } from '../../shared/processes'
import type { TrustInfo } from '../../shared/trust'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'packages.read' })

/**
 * The module catalog (decision 0011): every module with its state, a switch to turn it on or off, and its
 * settings. Admins only (`packages.read` to see, `packages.manage` to change). A module that needs setup cannot be
 * switched on; requirements are named. Switching off is the guided turn-off (ModuleTurnOffModal). A module that is
 * off but holds data shows "Off, data kept" with export and uninstall; uninstall backups are listed below.
 * Switching reloads the module switch, so the sidebar follows at once. Untrusted modules (decision 0011) show what
 * they may do, and are removed instead of uninstalled; admins allow and upload them above the list. Trust is visible
 * (decision 0011): the instance's trust in a card at the top (InstanceTrustCard), and each module's in
 * its badge (ModuleTrustBadge), both as SHADE worked them out. A module with processes (decision 0013 point 12) shows
 * them on its card (ModuleProcessesTable), and a module that is on its health (decision 0013 point 19, ModuleHealthCard),
 * both refreshed every 10 seconds while the page is open.
 */
const { t, te } = useI18n()
const can = useCan()
const toast = useToast()
const { reload: reloadSwitch } = useInstalledModuleSwitch()

useSeoMeta({ title: () => t('packages.title') })

const { data: plugins, error, refresh: refreshModules } = await useFetch<InstalledModuleInfo[]>('/api/packages/catalog', { default: () => [] })
const { data: trust, refresh: refreshTrust } = await useFetch<TrustInfo>('/api/packages/trust')
// Modules' processes on every worker (decision 0013 point 12), refreshed every 10 seconds while the page is open.
const { data: processes, refresh: refreshProcesses } = await useFetch<ProcessStatusView[]>('/api/packages/processes', { default: () => [] })
const processesOf = (plugin: InstalledModuleInfo) => processes.value.filter(row => row.plugin === plugin.name)
// Each module's health (decision 0013 point 19): what SHADE measured beside the module's own check.
const { data: health, refresh: refreshHealth } = await useFetch<InstalledModuleHealth[]>('/api/packages/health', { default: () => [] })
// The modules' health beside it (decision 0003 point 20.6): a paused or failing module shows on top of the list.
const { data: moduleHealth, refresh: refreshModuleHealth } = await useFetch<ModuleHealth[]>('/api/modules/health', { default: () => [] })
const healthOf = (plugin: InstalledModuleInfo) => health.value.find(row => row.plugin === plugin.name)
// The outside services SHADE stopped calling for a while (decision 0018 point 13.10): on top, and a module's on its card.
const { data: outsideServices, refresh: refreshOutsideServices } = await useFetch<OutsideService[]>('/api/outside-services', { default: () => [] })
const outsideOf = (plugin: InstalledModuleInfo) => outsideServices.value.filter(service => service.owner === `package:${plugin.name}`)
// The modules' calls out and the limits on them (decision 0011 point 13), beside the breakers.
const { data: outbound, refresh: refreshOutbound } = await useFetch<OutboundCalls>('/api/packages/outbound', { default: () => ({ defaultLimit: 120, calls: [], limits: [] }) })
let processTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  processTimer = setInterval(() => void Promise.all([refreshProcesses(), refreshHealth(), refreshModuleHealth(), refreshOutsideServices(), refreshOutbound()]), 10_000)
})
onBeforeUnmount(() => clearInterval(processTimer))
/** The modules, the counts and switch of the trust card, and the health of the modules that are on change together. */
const refresh = () => Promise.all([refreshModules(), refreshTrust(), refreshHealth(), refreshModuleHealth()])
const manage = computed(() => can('packages.manage'))
const busy = ref<string | null>(null)
/** A module's settings sections (`admin.settings`) are on its settings page too (navigation rework N1). */
const { settings: settingsSections } = useModuleParts()
const hasSections = (plugin: InstalledModuleInfo) => settingsSections.value.some(section => section.plugin === plugin.name)
const turningOff = ref<InstalledModuleInfo | null>(null)
const uninstalling = ref<InstalledModuleInfo | null>(null)
const removing = ref<InstalledModuleInfo | null>(null)

const { data: backups, refresh: refreshBackups } = await useFetch<ModuleBackupSummary[]>('/api/packages/catalog/backups', {
  default: () => [],
  immediate: can('packages.manage')
})

/** Module texts are translation keys under the module's camelCase name (`appointments.plugin.title`). */
const key = (plugin: InstalledModuleInfo, path: string) => `${plugin.name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.${path}`
/** A module's own title, else its name in words. */
const titleNamed = useModuleTitle()
const titleOf = (plugin: InstalledModuleInfo) => titleNamed(plugin.name)
const descriptionOf = (plugin: InstalledModuleInfo) => (te(key(plugin, 'description')) ? t(key(plugin, 'description')) : plugin.description)

async function toggle(plugin: InstalledModuleInfo, enabled: boolean) {
  if (!enabled) {
    turningOff.value = plugin
    return
  }
  busy.value = plugin.name
  try {
    await $fetch(`/api/packages/catalog/${plugin.name}/enabled`, { method: 'PUT', body: { enabled } })
    await Promise.all([refresh(), reloadSwitch()])
    toast.add({ title: enabled ? t('packages.switchedOn', { name: titleOf(plugin) }) : t('packages.switchedOff', { name: titleOf(plugin) }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('packages.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}

/** Approving installs a package and revoking switches a module off: the packages list and the switch follow. */
const packagesKey = ref(0)
async function onApprovalsChanged() {
  packagesKey.value++
  await Promise.all([refresh(), reloadSwitch()])
}

/** An untrusted module installed: the list, and the switch (its pages join the sidebar once it is on). */
async function onInstalled() {
  await Promise.all([refresh(), reloadSwitch()])
}

async function onTurnedOff(plugin: InstalledModuleInfo) {
  turningOff.value = null
  await Promise.all([refresh(), reloadSwitch()])
  toast.add({ title: t('packages.switchedOff', { name: titleOf(plugin) }), color: 'success' })
}

async function onRemoved() {
  removing.value = null
  await Promise.all([refresh(), reloadSwitch()])
}

async function onUninstalled() {
  uninstalling.value = null
  await Promise.all([refresh(), refreshBackups()])
}

const { run: deleteBackup } = useConfirmedAction<ModuleBackupSummary>({
  confirm: backup => ({
    title: t('packages.backups.deleteTitle', { name: titleNamed(backup.plugin) }),
    description: t('packages.backups.deleteDescription'),
    confirmLabel: t('common.actions.delete'),
    danger: true
  }),
  request: async (backup) => {
    await $fetch(`/api/packages/catalog/backups/${backup.id}`, { method: 'DELETE' })
  },
  failed: () => t('packages.backups.deleteFailed'),
  refresh: refreshBackups
})

/** Where a capability is set up: its screen, named after it (accounts: `/accounts`). */
const settingsPath = (capability: string) => (capability === 'accounts' ? '/accounts' : `/${capability}`)
</script>

<template>
  <UDashboardPanel id="modules">
    <template #header>
      <AdminTopBar :title="t('packages.title')" />
    </template>

    <template #body>
      <AdminPage :intro="t('packages.intro')">
        <ModuleHealthCard :modules="moduleHealth" />
        <OutsideServicesCard :services="outsideServices" @changed="services => (outsideServices = services)" />
        <OutboundCallsCard :outbound="outbound" @changed="value => (outbound = value)" />
        <InstanceTrustCard v-if="trust" :trust="trust" />
        <ModulePackagesPanel v-if="manage" :key="packagesKey" @changed="refresh" />
        <!-- Approvals (decision 0011 point 6): only while the operator switched them on. -->
        <ModuleApprovalPanel v-if="manage && trust?.approvalsOn" :approved="trust.approved" @changed="onApprovalsChanged" />
        <ModuleUntrustedPanel v-if="manage" @installed="onInstalled" @changed="refreshTrust" />
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <ListEmpty v-else-if="!plugins.length" icon="i-lucide-puzzle" :title="t('packages.none')" />
        <UCard v-for="plugin in plugins" :key="plugin.name" :data-testid="`plugin-${plugin.name}`">
          <div class="flex items-start gap-4">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="font-semibold text-highlighted">
                  {{ titleOf(plugin) }}
                </h2>
                <UBadge
                  v-if="plugin.enabled"
                  color="success"
                  variant="subtle"
                  :label="t('packages.status.on')"
                />
                <UBadge
                  v-else-if="plugin.holdsData"
                  color="neutral"
                  variant="subtle"
                  :label="t('packages.status.offDataKept')"
                />
                <UBadge
                  v-else-if="!plugin.needsSetup"
                  color="neutral"
                  variant="subtle"
                  :label="t('packages.status.off')"
                />
                <!-- Also next to "Off, data kept": it says why the switch is disabled. -->
                <UBadge
                  v-if="!plugin.enabled && plugin.needsSetup"
                  color="warning"
                  variant="subtle"
                  :label="t('packages.status.needsSetup')"
                />
                <ModuleTrustBadge v-if="plugin.trust" :trust="plugin.trust" />
                <span class="text-xs text-dimmed">{{ plugin.version }}</span>
              </div>
              <p class="mt-1 text-sm text-muted">
                {{ descriptionOf(plugin) }}
              </p>
              <p v-if="plugin.missingCapabilities.length" class="mt-1 text-xs text-warning">
                {{ t('packages.missingCapabilities') }}
                <template v-for="(capability, index) in plugin.missingCapabilities" :key="capability">
                  <span v-if="index">, </span>
                  <ULink :to="settingsPath(capability)" class="underline">{{ t(`packages.capabilitySettings.${capability}`) }}</ULink>
                </template>
              </p>
              <!-- Who signed its sandbox package is on its trust badge. -->
              <p v-if="plugin.untrusted" class="mt-1 text-xs text-muted">
                {{ plugin.untrusted.author ? t('packages.install.author', { author: plugin.untrusted.author }) : t('packages.install.noAuthor') }}
                ·
                {{ plugin.untrusted.capabilities.map(capability => t(`packages.untrusted.capabilities.${capability.replace(':', '_')}`)).join(' · ') }}
                <template v-if="plugin.untrusted.hosts.length">
                  ({{ plugin.untrusted.hosts.join(', ') }})
                </template>
              </p>
              <!-- The sandbox stopped it for using too much CPU or memory (decision 0011); the detail in the tooltip. -->
              <p
                v-if="plugin.untrusted?.stoppedReason"
                class="mt-1 text-xs text-error"
                :title="plugin.untrusted.stoppedReason"
                data-testid="plugin-stopped"
              >
                {{ t('packages.untrusted.stopped') }}
              </p>
              <p v-if="plugin.requires.length" class="mt-1 text-xs text-muted">
                {{ t('packages.requires', { names: plugin.requires.map(titleNamed).join(', ') }) }}
              </p>
              <p v-if="plugin.requiredBy.length" class="mt-1 text-xs text-muted">
                {{ t('packages.requiredBy', { names: plugin.requiredBy.map(titleNamed).join(', ') }) }}
              </p>
              <!-- Its capabilities (decision 0011): active or skipped, with a switch for each optional one. -->
              <ModuleCapabilitiesList :plugin="plugin.name" class="mt-1" />
              <!-- Its processes on every worker (decision 0013 point 12): state, restarts, last error, Restart. -->
              <ModuleProcessesTable
                v-if="processesOf(plugin).length"
                :plugin="plugin.name"
                :rows="processesOf(plugin)"
                class="mt-2"
                @restarted="refreshProcesses()"
              />
              <!-- Its health (decision 0013 point 19), while it is on: a badge, and what is wrong when something is. -->
              <InstalledModuleHealthCard
                v-if="plugin.enabled && healthOf(plugin)"
                :health="healthOf(plugin)!"
                :outside="outsideOf(plugin)"
                class="mt-2"
              />
            </div>
            <div class="flex items-center gap-2">
              <UButton
                v-if="plugin.untrusted && !plugin.enabled && manage"
                color="error"
                variant="ghost"
                size="sm"
                icon="i-lucide-trash"
                :label="t('packages.untrusted.remove')"
                @click="removing = plugin"
              />
              <template v-if="!plugin.untrusted && !plugin.enabled && plugin.holdsData && manage">
                <UButton
                  :to="`/api/packages/catalog/${plugin.name}/export`"
                  external
                  download
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-download"
                  :label="t('packages.export')"
                />
                <UButton
                  color="error"
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-trash"
                  :label="t('packages.uninstall.open')"
                  @click="uninstalling = plugin"
                />
              </template>
              <UButton
                v-if="(plugin.settings || hasSections(plugin)) && manage"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-lucide-settings"
                :label="t('packages.settings.open')"
                :to="`/module-settings/${plugin.name}`"
              />
              <USwitch
                :model-value="plugin.enabled"
                :loading="busy === plugin.name"
                :disabled="!manage || busy !== null || (!plugin.enabled && plugin.needsSetup) || (plugin.enabled && plugin.requiredBy.length > 0)"
                :aria-label="t('packages.switchLabel', { name: titleOf(plugin) })"
                @update:model-value="toggle(plugin, $event)"
              />
            </div>
          </div>
        </UCard>

        <section v-if="backups.length" class="mt-4 flex flex-col gap-2">
          <h2 class="font-semibold text-highlighted">
            {{ t('packages.backups.title') }}
          </h2>
          <p class="text-sm text-muted">
            {{ t('packages.backups.help') }}
          </p>
          <ul class="divide-y divide-default rounded-xl ring ring-default">
            <li v-for="backup in backups" :key="backup.id" class="flex items-center gap-2 px-3 py-2 text-sm">
              <span class="flex-1">
                {{ t('packages.backups.item', { name: titleNamed(backup.plugin), rows: backup.rows, date: formatDate(backup.createdAt) }) }}
              </span>
              <UButton
                :to="`/api/packages/catalog/backups/${backup.id}`"
                external
                download
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-lucide-download"
                :aria-label="`${t('packages.backups.download')}: ${titleNamed(backup.plugin)}`"
                :title="`${t('packages.backups.download')}: ${titleNamed(backup.plugin)}`"
              />
              <UButton
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-lucide-trash"
                :aria-label="`${t('common.actions.delete')}: ${titleNamed(backup.plugin)}`"
                :title="`${t('common.actions.delete')}: ${titleNamed(backup.plugin)}`"
                @click="deleteBackup(backup)"
              />
            </li>
          </ul>
        </section>
      </AdminPage>
      <ModuleTurnOffModal
        v-if="turningOff"
        :name="turningOff.name"
        :title="titleOf(turningOff)"
        @close="turningOff = null"
        @done="onTurnedOff(turningOff!)"
      />
      <ModuleRemoveModal
        v-if="removing"
        :name="removing.name"
        :title="titleOf(removing)"
        @close="removing = null"
        @done="onRemoved"
      />
      <ModuleUninstallModal
        v-if="uninstalling"
        :name="uninstalling.name"
        :title="titleOf(uninstalling)"
        :built-on-by="uninstalling.builtOnBy.map(titleNamed)"
        @close="uninstalling = null"
        @done="onUninstalled"
      />
    </template>
  </UDashboardPanel>
</template>
