<script setup lang="ts">
import type { DashboardLayoutView, DashboardModule } from '@shadestack/core/schema'

const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()

useSeoMeta({ title: () => t('app.dashboard.title') })

// A new instance's first-run plugin step (decision 0007 point 10): while it is to come, the dashboard leads there. A
// catalogue that can't be read is said, and the dashboard still opens.
if (can('plugins.manage')) {
  try {
    if (await $fetch<unknown>('/api/plugins/setup')) await navigateTo('/setup', { replace: true })
  } catch (error) {
    toast.add({ title: t('pluginManager.setup.catalogueFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/**
 * The dashboard (decision 0009 point 22): the editor's layout of modules (their own, else the instance's default, else the
 * built-in one: the greeting, then every module in the default layout), on a 12-column grid. Customize (step D2)
 * arranges a draft of it: Save keeps it as theirs, Save as default for everyone (admins) as the instance's, and Reset
 * brings back the default.
 */
const { data: layout, error: layoutError, refresh } = await useFetch<DashboardLayoutView>('/api/dashboard/layout', { key: 'dashboard:layout' })
const { modules, byId, builtIn, resolve } = useDashboardModules()
const current = computed<DashboardModule[]>(() => (layout.value && layout.value.source !== 'built-in' ? layout.value.modules : builtIn.value))
const items = computed(() => resolve(current.value))

const customizing = ref(false)
const draft = ref<DashboardModule[]>([])
const dirty = computed(() => customizing.value && JSON.stringify(draft.value) !== JSON.stringify(current.value))
useUnsavedGuard(dirty)
const busy = ref(false)
const mayDefault = computed(() => can('settings.update'))

function customize() {
  // Not while the layout did not load: the built-in one shown instead would be saved over the editor's own.
  if (!layout.value) return
  // Only the modules this editor has: one of a plugin that is off is left out of the draft, and kept when saving.
  draft.value = structuredClone(toRaw(current.value))
  customizing.value = true
}
/** What the saved layout keeps of the modules this editor can't see now (a plugin off), after the draft's. */
const kept = () => current.value.filter(entry => !byId.value.has(entry.module) && !draft.value.some(item => item.module === entry.module))

async function save(scope: 'own' | 'default') {
  busy.value = true
  try {
    layout.value = await $fetch<DashboardLayoutView>('/api/dashboard/layout', { method: 'PUT', body: { scope, modules: [...draft.value, ...kept()] } })
    if (scope === 'default') await refresh()
    customizing.value = false
    toast.add({ title: t(scope === 'own' ? 'app.dashboard.customize.saved' : 'app.dashboard.customize.savedDefault'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('app.dashboard.customize.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}

async function reset() {
  const ok = await confirm({ title: t('app.dashboard.customize.resetTitle'), description: t('app.dashboard.customize.resetDescription'), confirmLabel: t('app.dashboard.customize.reset') })
  if (!ok) return
  busy.value = true
  try {
    layout.value = await $fetch<DashboardLayoutView>('/api/dashboard/layout', { method: 'DELETE', query: { scope: 'own' } })
    customizing.value = false
    toast.add({ title: t('app.dashboard.customize.wasReset'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('app.dashboard.customize.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="home">
    <template #header>
      <UDashboardNavbar :title="t('app.dashboard.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <template v-if="customizing">
            <UButton
              v-if="layout?.source === 'own'"
              color="neutral"
              variant="ghost"
              :label="t('app.dashboard.customize.reset')"
              :disabled="busy"
              @click="reset"
            />
            <UButton
              color="neutral"
              variant="ghost"
              :label="t('common.actions.cancel')"
              :disabled="busy"
              @click="customizing = false"
            />
            <UButton
              v-if="mayDefault"
              color="neutral"
              variant="outline"
              :label="t('app.dashboard.customize.saveDefault')"
              :loading="busy"
              @click="save('default')"
            />
            <UButton
              :label="t('common.actions.save')"
              :loading="busy"
              data-testid="dashboard-save"
              @click="save('own')"
            />
          </template>
          <UButton
            v-else
            color="neutral"
            variant="outline"
            icon="i-lucide-layout-dashboard"
            :disabled="!layout"
            :label="t('app.dashboard.customize.open')"
            data-testid="dashboard-customize"
            @click="customize"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage v-if="layoutError && !layout" width="wide">
        <ListError :error="layoutError" @retry="refresh()" />
      </AdminPage>
      <AdminPage v-else width="wide">
        <template v-if="customizing">
          <p class="text-sm text-muted">
            {{ t('app.dashboard.customize.intro') }}
          </p>
          <DashboardEditor v-model="draft" :modules="modules" :by-id="byId" />
          <USeparator :label="t('app.dashboard.customize.preview')" />
          <DashboardModules :items="resolve(draft)" />
        </template>
        <DashboardModules v-else :items="items" />
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
