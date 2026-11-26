<script setup lang="ts">
import type { PluginInfo } from '../../../shared/plugins'

// Plugin configuration: admins only (the API refuses others anyway).
definePageMeta({ can: 'plugins.manage' })

/**
 * A plugin's settings (navigation rework N1), a page of the settings area's Plugins group: its fields
 * (`settings.fields`, decision 0011) and then its own settings sections (`admin.settings`, decision 0012), which were a
 * slideover on the Plugins page and tabs of Settings.
 */
const route = useRoute()
const { t, te } = useI18n()
const name = computed(() => String(route.params.name))

const { data: catalog, error, refresh } = await useFetch<PluginInfo[]>('/api/plugins/catalog')
const plugin = computed(() => catalog.value?.find(item => item.name === name.value) ?? null)
const { settings: allSections } = usePluginParts()
const sections = computed(() => allSections.value.filter(section => section.plugin === name.value))

const key = (path: string) => `${name.value.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.${path}`
const title = computed(() => (te(key('title')) ? t(key('title')) : name.value))
const label = (text: string) => (te(text) ? t(text) : text)
useSeoMeta({ title: () => t('pluginManager.settings.title', { name: title.value }) })
</script>

<template>
  <UDashboardPanel id="plugin-settings">
    <template #header>
      <UDashboardNavbar :title="t('pluginManager.settings.title', { name: title })">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage width="narrow">
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <UAlert
          v-else-if="!plugin"
          color="neutral"
          variant="subtle"
          icon="i-lucide-puzzle"
          :title="t('pluginManager.settings.missing', { name })"
        />
        <template v-else>
          <PluginSettingsForm
            v-if="plugin.settings"
            :key="`${plugin.name}:${plugin.settings.updatedAt}`"
            :plugin="plugin"
            @saved="refresh()"
            @reload="refresh()"
          />
          <UPageCard
            v-for="section in sections"
            :key="section.id"
            :title="label(section.label)"
            variant="subtle"
            :data-testid="`plugin-settings-part-${section.id}`"
          >
            <PluginPart :part="section" :attrs="{ plugin: section.plugin }" />
          </UPageCard>
        </template>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
