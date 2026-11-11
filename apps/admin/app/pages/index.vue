<script setup lang="ts">
import type { DashboardLayoutView } from '@shadestack/core/schema'

const { t } = useI18n()

useSeoMeta({ title: () => t('app.dashboard.title') })

/**
 * The dashboard (decision 0038): the editor's layout of modules (their own, else the instance's default, else the
 * built-in one: the greeting, then every module in the default layout), on a 12-column grid.
 */
const { data: layout } = await useFetch<DashboardLayoutView>('/api/dashboard/layout', { key: 'dashboard:layout' })
const { builtIn, resolve } = useDashboardModules()
const items = computed(() => resolve(layout.value && layout.value.source !== 'built-in' ? layout.value.modules : builtIn.value))
</script>

<template>
  <UDashboardPanel id="home">
    <template #header>
      <UDashboardNavbar :title="t('app.dashboard.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage width="wide">
        <DashboardModules :items="items" />
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
