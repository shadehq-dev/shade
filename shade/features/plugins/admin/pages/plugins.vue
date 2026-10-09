<script setup lang="ts">
import type { PluginInfo } from '../../shared/plugins'

/**
 * The plugin catalog (decision 0011): every plugin with its state, a switch to turn it on or off, and its
 * settings. Admins only (`plugins.read` to see, `plugins.manage` to change). A plugin that needs setup cannot be
 * switched on; requirements are named. Switching reloads the plugin switch, so the sidebar follows at once.
 */
const { t, te } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const { reload: reloadSwitch } = usePluginSwitch()

useSeoMeta({ title: () => t('plugins.title') })

const { data: plugins, refresh } = await useFetch<PluginInfo[]>('/api/plugin-catalog', { default: () => [] })
const manage = computed(() => can('plugins.manage'))
const busy = ref<string | null>(null)
const settingsOf = ref<PluginInfo | null>(null)

/** Plugin texts are translation keys under the plugin's camelCase name (`contactForm.plugin.title`). */
const key = (plugin: PluginInfo, path: string) => `${plugin.name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.${path}`
const titleOf = (plugin: PluginInfo) => (te(key(plugin, 'title')) ? t(key(plugin, 'title')) : plugin.name)
const descriptionOf = (plugin: PluginInfo) => (te(key(plugin, 'description')) ? t(key(plugin, 'description')) : plugin.description)
const titleNamed = (name: string) => {
  const plugin = plugins.value.find(candidate => candidate.name === name)
  return plugin ? titleOf(plugin) : name
}

async function toggle(plugin: PluginInfo, enabled: boolean) {
  if (!enabled) {
    const ok = await confirm({
      title: t('plugins.off.title', { name: titleOf(plugin) }),
      description: t('plugins.off.description'),
      confirmLabel: t('plugins.off.confirm'),
      danger: true
    })
    if (!ok) return
  }
  busy.value = plugin.name
  try {
    await $fetch(`/api/plugin-catalog/${plugin.name}/enabled`, { method: 'PUT', body: { enabled } })
    await Promise.all([refresh(), reloadSwitch()])
    toast.add({ title: enabled ? t('plugins.switchedOn', { name: titleOf(plugin) }) : t('plugins.switchedOff', { name: titleOf(plugin) }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('plugins.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}

async function onSaved() {
  await refresh()
  settingsOf.value = null
}
</script>

<template>
  <UDashboardPanel id="plugins">
    <template #header>
      <UDashboardNavbar :title="t('plugins.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <p class="text-sm text-muted">
          {{ t('plugins.intro') }}
        </p>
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
                  :label="t('plugins.status.on')"
                />
                <UBadge
                  v-else-if="plugin.needsSetup"
                  color="warning"
                  variant="subtle"
                  :label="t('plugins.status.needsSetup')"
                />
                <UBadge
                  v-else
                  color="neutral"
                  variant="subtle"
                  :label="t('plugins.status.off')"
                />
                <span class="text-xs text-dimmed">{{ plugin.version }}</span>
              </div>
              <p class="mt-1 text-sm text-muted">
                {{ descriptionOf(plugin) }}
              </p>
              <p v-if="plugin.requires.length" class="mt-1 text-xs text-muted">
                {{ t('plugins.requires', { names: plugin.requires.map(titleNamed).join(', ') }) }}
              </p>
              <p v-if="plugin.requiredBy.length" class="mt-1 text-xs text-muted">
                {{ t('plugins.requiredBy', { names: plugin.requiredBy.map(titleNamed).join(', ') }) }}
              </p>
            </div>
            <div class="flex items-center gap-2">
              <UButton
                v-if="plugin.settings && manage"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-lucide-settings"
                :label="t('plugins.settings.open')"
                @click="settingsOf = plugin"
              />
              <USwitch
                :model-value="plugin.enabled"
                :loading="busy === plugin.name"
                :disabled="!manage || busy !== null || (!plugin.enabled && plugin.needsSetup) || (plugin.enabled && plugin.requiredBy.length > 0)"
                :aria-label="t('plugins.switchLabel', { name: titleOf(plugin) })"
                @update:model-value="toggle(plugin, $event)"
              />
            </div>
          </div>
        </UCard>
      </div>
      <PluginSettingsSlideover
        v-if="settingsOf"
        :plugin="settingsOf"
        :title="titleOf(settingsOf)"
        @close="settingsOf = null"
        @saved="onSaved"
      />
    </template>
  </UDashboardPanel>
</template>
