<script setup lang="ts">
import type { FeatureHealth, OutsideService } from '../../../health/shared'
import type { PluginHealth } from '../../shared/health'
import type { OutboundCalls } from '../../shared/outbound'
import type { PluginBackupSummary, PluginInfo } from '../../shared/plugins'
import type { ProcessStatusView } from '../../shared/processes'
import type { TrustInfo } from '../../shared/trust'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'plugins.read' })

/**
 * The plugin catalog (decision 0007): every plugin with its state, a switch to turn it on or off, and its
 * settings. Admins only (`plugins.read` to see, `plugins.manage` to change). A plugin that needs setup cannot be
 * switched on; requirements are named. Switching off is the guided turn-off (PluginTurnOffModal). A plugin that is
 * off but holds data shows "Off, data kept" with export and uninstall; uninstall backups are listed below.
 * Switching reloads the plugin switch, so the sidebar follows at once. Untrusted plugins (decision 0007) show what
 * they may do, and are removed instead of uninstalled; admins allow and upload them above the list. Trust is visible
 * (decision 0007): the instance's trust in a card at the top (InstanceTrustCard), and each plugin's in
 * its badge (PluginTrustBadge), both as SHADE worked them out. A plugin with processes (decision 0010 point 16) shows
 * them on its card (PluginProcessesTable), and a plugin that is on its health (decision 0010 point 23, PluginHealthCard),
 * both refreshed every 10 seconds while the page is open.
 */
const { t, te } = useI18n()
const can = useCan()
const toast = useToast()
const { reload: reloadSwitch } = usePluginSwitch()

useSeoMeta({ title: () => t('pluginManager.title') })

const { data: plugins, error, refresh: refreshPlugins } = await useFetch<PluginInfo[]>('/api/plugins/catalog', { default: () => [] })
const { data: trust, refresh: refreshTrust } = await useFetch<TrustInfo>('/api/plugins/trust')
// Plugins' processes on every worker (decision 0010 point 16), refreshed every 10 seconds while the page is open.
const { data: processes, refresh: refreshProcesses } = await useFetch<ProcessStatusView[]>('/api/plugins/processes', { default: () => [] })
const processesOf = (plugin: PluginInfo) => processes.value.filter(row => row.plugin === plugin.name)
// Each plugin's health (decision 0010 point 23): what SHADE measured beside the plugin's own check.
const { data: health, refresh: refreshHealth } = await useFetch<PluginHealth[]>('/api/plugins/health', { default: () => [] })
// The core features' health beside it (decision 0004 point 20.6): a paused or failing feature shows on top of the list.
const { data: featureHealth, refresh: refreshFeatureHealth } = await useFetch<FeatureHealth[]>('/api/features/health', { default: () => [] })
const healthOf = (plugin: PluginInfo) => health.value.find(row => row.plugin === plugin.name)
// The outside services SHADE stopped calling for a while (decision 0019 point 13.10): on top, and a plugin's on its card.
const { data: outsideServices, refresh: refreshOutsideServices } = await useFetch<OutsideService[]>('/api/outside-services', { default: () => [] })
const outsideOf = (plugin: PluginInfo) => outsideServices.value.filter(service => service.owner === `plugin:${plugin.name}`)
// The plugins' calls out and the limits on them (decision 0008 point 3), beside the breakers.
const { data: outbound, refresh: refreshOutbound } = await useFetch<OutboundCalls>('/api/plugins/outbound', { default: () => ({ defaultLimit: 120, calls: [], limits: [] }) })
let processTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  processTimer = setInterval(() => void Promise.all([refreshProcesses(), refreshHealth(), refreshFeatureHealth(), refreshOutsideServices(), refreshOutbound()]), 10_000)
})
onBeforeUnmount(() => clearInterval(processTimer))
/** The plugins, the counts and switch of the trust card, and the health of the plugins that are on change together. */
const refresh = () => Promise.all([refreshPlugins(), refreshTrust(), refreshHealth(), refreshFeatureHealth()])
const manage = computed(() => can('plugins.manage'))
const busy = ref<string | null>(null)
/** A plugin's settings sections (`admin.settings`) are on its settings page too (navigation rework N1). */
const { settings: settingsSections } = usePluginParts()
const hasSections = (plugin: PluginInfo) => settingsSections.value.some(section => section.plugin === plugin.name)
const turningOff = ref<PluginInfo | null>(null)
const uninstalling = ref<PluginInfo | null>(null)
const removing = ref<PluginInfo | null>(null)

const { data: backups, refresh: refreshBackups } = await useFetch<PluginBackupSummary[]>('/api/plugins/catalog/backups', {
  default: () => [],
  immediate: can('plugins.manage')
})

/** Plugin texts are translation keys under the plugin's camelCase name (`appointments.plugin.title`). */
const key = (plugin: PluginInfo, path: string) => `${plugin.name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.${path}`
const titleOf = (plugin: PluginInfo) => (te(key(plugin, 'title')) ? t(key(plugin, 'title')) : plugin.name)
const descriptionOf = (plugin: PluginInfo) => (te(key(plugin, 'description')) ? t(key(plugin, 'description')) : plugin.description)
const titleNamed = (name: string) => {
  const plugin = plugins.value.find(candidate => candidate.name === name)
  return plugin ? titleOf(plugin) : name
}

async function toggle(plugin: PluginInfo, enabled: boolean) {
  if (!enabled) {
    turningOff.value = plugin
    return
  }
  busy.value = plugin.name
  try {
    await $fetch(`/api/plugins/catalog/${plugin.name}/enabled`, { method: 'PUT', body: { enabled } })
    await Promise.all([refresh(), reloadSwitch()])
    toast.add({ title: enabled ? t('pluginManager.switchedOn', { name: titleOf(plugin) }) : t('pluginManager.switchedOff', { name: titleOf(plugin) }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('pluginManager.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}

/** Approving installs a package and revoking switches a plugin off: the packages list and the switch follow. */
const packagesKey = ref(0)
async function onApprovalsChanged() {
  packagesKey.value++
  await Promise.all([refresh(), reloadSwitch()])
}

/** An untrusted plugin installed: the list, and the switch (its pages join the sidebar once it is on). */
async function onInstalled() {
  await Promise.all([refresh(), reloadSwitch()])
}

async function onTurnedOff(plugin: PluginInfo) {
  turningOff.value = null
  await Promise.all([refresh(), reloadSwitch()])
  toast.add({ title: t('pluginManager.switchedOff', { name: titleOf(plugin) }), color: 'success' })
}

async function onRemoved() {
  removing.value = null
  await Promise.all([refresh(), reloadSwitch()])
}

async function onUninstalled() {
  uninstalling.value = null
  await Promise.all([refresh(), refreshBackups()])
}

const confirm = useConfirm()
async function deleteBackup(backup: PluginBackupSummary) {
  const ok = await confirm({
    title: t('pluginManager.backups.deleteTitle', { name: titleNamed(backup.plugin) }),
    description: t('pluginManager.backups.deleteDescription'),
    confirmLabel: t('common.actions.delete'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/plugins/catalog/backups/${backup.id}`, { method: 'DELETE' })
    await refreshBackups()
  } catch (error) {
    toast.add({ title: t('pluginManager.backups.deleteFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Where a capability is set up: its screen, named after it (user accounts: `/users`). */
const settingsPath = (capability: string) => (capability === 'user-accounts' ? '/users' : `/${capability}`)
</script>

<template>
  <UDashboardPanel id="plugins">
    <template #header>
      <UDashboardNavbar :title="t('pluginManager.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage :intro="t('pluginManager.intro')">
        <FeatureHealthCard :features="featureHealth" />
        <OutsideServicesCard :services="outsideServices" @changed="services => (outsideServices = services)" />
        <OutboundCallsCard :outbound="outbound" @changed="value => (outbound = value)" />
        <InstanceTrustCard v-if="trust" :trust="trust" />
        <PluginPackagesPanel v-if="manage" :key="packagesKey" @changed="refresh" />
        <!-- Approvals (decision 0007 point 6): only while the operator switched them on. -->
        <PluginApprovalPanel v-if="manage && trust?.approvalsOn" :approved="trust.approved" @changed="onApprovalsChanged" />
        <PluginUntrustedPanel v-if="manage" @installed="onInstalled" @changed="refreshTrust" />
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <ListEmpty v-else-if="!plugins.length" icon="i-lucide-puzzle" :title="t('pluginManager.none')" />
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
                  :label="t('pluginManager.status.on')"
                />
                <UBadge
                  v-else-if="plugin.holdsData"
                  color="neutral"
                  variant="subtle"
                  :label="t('pluginManager.status.offDataKept')"
                />
                <UBadge
                  v-else-if="!plugin.needsSetup"
                  color="neutral"
                  variant="subtle"
                  :label="t('pluginManager.status.off')"
                />
                <!-- Also next to "Off, data kept": it says why the switch is disabled. -->
                <UBadge
                  v-if="!plugin.enabled && plugin.needsSetup"
                  color="warning"
                  variant="subtle"
                  :label="t('pluginManager.status.needsSetup')"
                />
                <PluginTrustBadge v-if="plugin.trust" :trust="plugin.trust" />
                <span class="text-xs text-dimmed">{{ plugin.version }}</span>
              </div>
              <p class="mt-1 text-sm text-muted">
                {{ descriptionOf(plugin) }}
              </p>
              <p v-if="plugin.missingCapabilities.length" class="mt-1 text-xs text-warning">
                {{ t('pluginManager.missingCapabilities') }}
                <template v-for="(capability, index) in plugin.missingCapabilities" :key="capability">
                  <span v-if="index">, </span>
                  <ULink :to="settingsPath(capability)" class="underline">{{ t(`pluginManager.capabilitySettings.${capability}`) }}</ULink>
                </template>
              </p>
              <!-- Who signed its sandbox package is on its trust badge. -->
              <p v-if="plugin.untrusted" class="mt-1 text-xs text-muted">
                {{ plugin.untrusted.author ? t('pluginManager.install.author', { author: plugin.untrusted.author }) : t('pluginManager.install.noAuthor') }}
                ·
                {{ plugin.untrusted.capabilities.map(capability => t(`pluginManager.untrusted.capabilities.${capability.replace(':', '_')}`)).join(' · ') }}
                <template v-if="plugin.untrusted.hosts.length">
                  ({{ plugin.untrusted.hosts.join(', ') }})
                </template>
              </p>
              <!-- The sandbox stopped it for using too much CPU or memory (decision 0007); the detail in the tooltip. -->
              <p
                v-if="plugin.untrusted?.stoppedReason"
                class="mt-1 text-xs text-error"
                :title="plugin.untrusted.stoppedReason"
                data-testid="plugin-stopped"
              >
                {{ t('pluginManager.untrusted.stopped') }}
              </p>
              <p v-if="plugin.requires.length" class="mt-1 text-xs text-muted">
                {{ t('pluginManager.requires', { names: plugin.requires.map(titleNamed).join(', ') }) }}
              </p>
              <p v-if="plugin.requiredBy.length" class="mt-1 text-xs text-muted">
                {{ t('pluginManager.requiredBy', { names: plugin.requiredBy.map(titleNamed).join(', ') }) }}
              </p>
              <!-- Its capabilities (decision 0008): active or skipped, with a switch for each optional one. -->
              <PluginCapabilitiesList :plugin="plugin.name" class="mt-1" />
              <!-- Its processes on every worker (decision 0010 point 16): state, restarts, last error, Restart. -->
              <PluginProcessesTable
                v-if="processesOf(plugin).length"
                :plugin="plugin.name"
                :rows="processesOf(plugin)"
                class="mt-2"
                @restarted="refreshProcesses()"
              />
              <!-- Its health (decision 0010 point 23), while it is on: a badge, and what is wrong when something is. -->
              <PluginHealthCard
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
                :label="t('pluginManager.untrusted.remove')"
                @click="removing = plugin"
              />
              <template v-if="!plugin.untrusted && !plugin.enabled && plugin.holdsData && manage">
                <UButton
                  :to="`/api/plugins/catalog/${plugin.name}/export`"
                  external
                  download
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-download"
                  :label="t('pluginManager.export')"
                />
                <UButton
                  color="error"
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-trash"
                  :label="t('pluginManager.uninstall.open')"
                  @click="uninstalling = plugin"
                />
              </template>
              <UButton
                v-if="(plugin.settings || hasSections(plugin)) && manage"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-lucide-settings"
                :label="t('pluginManager.settings.open')"
                :to="`/plugin-settings/${plugin.name}`"
              />
              <USwitch
                :model-value="plugin.enabled"
                :loading="busy === plugin.name"
                :disabled="!manage || busy !== null || (!plugin.enabled && plugin.needsSetup) || (plugin.enabled && plugin.requiredBy.length > 0)"
                :aria-label="t('pluginManager.switchLabel', { name: titleOf(plugin) })"
                @update:model-value="toggle(plugin, $event)"
              />
            </div>
          </div>
        </UCard>

        <section v-if="backups.length" class="mt-4 flex flex-col gap-2">
          <h2 class="font-semibold text-highlighted">
            {{ t('pluginManager.backups.title') }}
          </h2>
          <p class="text-sm text-muted">
            {{ t('pluginManager.backups.help') }}
          </p>
          <ul class="divide-y divide-default rounded-md ring ring-default">
            <li v-for="backup in backups" :key="backup.id" class="flex items-center gap-2 px-3 py-2 text-sm">
              <span class="flex-1">
                {{ t('pluginManager.backups.item', { name: titleNamed(backup.plugin), rows: backup.rows, date: formatDate(backup.createdAt) }) }}
              </span>
              <UButton
                :to="`/api/plugins/catalog/backups/${backup.id}`"
                external
                download
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-lucide-download"
                :aria-label="`${t('pluginManager.backups.download')}: ${titleNamed(backup.plugin)}`"
                :title="`${t('pluginManager.backups.download')}: ${titleNamed(backup.plugin)}`"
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
      <PluginTurnOffModal
        v-if="turningOff"
        :name="turningOff.name"
        :title="titleOf(turningOff)"
        @close="turningOff = null"
        @done="onTurnedOff(turningOff!)"
      />
      <PluginRemoveModal
        v-if="removing"
        :name="removing.name"
        :title="titleOf(removing)"
        @close="removing = null"
        @done="onRemoved"
      />
      <PluginUninstallModal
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
