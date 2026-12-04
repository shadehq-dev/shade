<script setup lang="ts">
import type { InstalledModuleInfo } from '../../../shared/modules'

// Module configuration: admins only (the API refuses others anyway).
definePageMeta({ can: 'packages.manage' })

/**
 * A module's settings (navigation rework N1), a page of the settings area's Modules group: its fields
 * (`settings.fields`, decision 0011) and then its own settings sections (`admin.settings`, decision 0012), which were a
 * slideover on the Modules page and tabs of Settings.
 */
const route = useRoute()
const { t, te } = useI18n()
const name = computed(() => String(route.params.name))

const { data: catalog, error, refresh } = await useFetch<InstalledModuleInfo[]>('/api/packages/catalog')
const plugin = computed(() => catalog.value?.find(item => item.name === name.value) ?? null)
const { settings: allSections } = useModuleParts()
const sections = computed(() => allSections.value.filter(section => section.plugin === name.value))

const key = (path: string) => `${name.value.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.${path}`
const title = computed(() => (te(key('title')) ? t(key('title')) : name.value))
const label = (text: string) => (te(text) ? t(text) : text)
useSeoMeta({ title: () => t('packages.settings.title', { name: title.value }) })
</script>

<template>
  <UDashboardPanel id="module-settings">
    <template #header>
      <AdminTopBar :title="t('packages.settings.title', { name: title })" />
    </template>

    <template #body>
      <AdminPage>
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <UAlert
          v-else-if="!plugin"
          color="neutral"
          variant="subtle"
          icon="i-lucide-puzzle"
          :title="t('packages.settings.missing', { name })"
        />
        <template v-else>
          <AdminFormGrid>
            <ModuleSettingsForm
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
              :data-testid="`module-settings-part-${section.id}`"
            >
              <ModulePart :part="section" :attrs="{ plugin: section.plugin }" />
            </UPageCard>
          </AdminFormGrid>
        </template>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
