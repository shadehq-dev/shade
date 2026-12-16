<script setup lang="ts">
import type { DashboardLayoutView, DashboardCard } from '@shadestack/core/schema'

const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()

useSeoMeta({ title: () => t('app.dashboard.title') })

// A new instance's first-run module step (decision 0011 point 10): while it is to come, the dashboard leads there. A
// catalogue that can't be read is said, and the dashboard still opens.
if (can('packages.manage')) {
  try {
    if (await $fetch<unknown>('/api/packages/setup')) await navigateTo('/setup', { replace: true })
  } catch (error) {
    toast.add({ title: t('packages.setup.catalogueFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/**
 * The dashboard (decision 0012 point 22): the editor's layout of cards (their own, else the instance's default, else the
 * built-in one: the greeting, then every card in the default layout), on a 12-column grid. Customize (step D2)
 * arranges a draft of it: Save keeps it as theirs, Save as default for everyone (admins) as the instance's, and Reset
 * brings back the default.
 */
const { data: layout, error: layoutError, refresh } = await useFetch<DashboardLayoutView>('/api/dashboard/layout', { key: 'dashboard:layout' })

// RS6f: the flavour's sample content, when it was taken, is removed in one action from here.
const sampleTotal = ref(0)
if (can('packages.manage')) {
  try {
    sampleTotal.value = (await $fetch<{ total: number }>('/api/packages/flavours/sample')).total
  } catch {
    // The control stays hidden when the state cannot be read.
  }
}
const removingSample = ref(false)
async function removeSample() {
  const ok = await confirm({ title: t('app.dashboard.sample.removeTitle'), description: t('app.dashboard.sample.removeDescription'), confirmLabel: t('app.dashboard.sample.remove') })
  if (!ok) return
  removingSample.value = true
  try {
    await $fetch('/api/packages/flavours/sample/remove', { method: 'POST' })
    sampleTotal.value = 0
    toast.add({ title: t('app.dashboard.sample.removed'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('app.dashboard.sample.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    removingSample.value = false
  }
}
const { cards, byId, builtIn, resolve } = useDashboardCards()
const current = computed<DashboardCard[]>(() => (layout.value && layout.value.source !== 'built-in' ? layout.value.cards : builtIn.value))
const items = computed(() => resolve(current.value))

const customizing = ref(false)
const draft = ref<DashboardCard[]>([])
const dirty = computed(() => customizing.value && JSON.stringify(draft.value) !== JSON.stringify(current.value))
useUnsavedGuard(dirty)
const busy = ref(false)
const mayDefault = computed(() => can('settings.update'))

function customize() {
  // Not while the layout did not load: the built-in one shown instead would be saved over the editor's own.
  if (!layout.value) return
  // Only the cards this editor has: one of a module that is off is left out of the draft, and kept when saving.
  draft.value = structuredClone(toRaw(current.value))
  customizing.value = true
}
/** What the saved layout keeps of the cards this editor can't see now (a module off), after the draft's. */
const kept = () => current.value.filter(entry => !byId.value.has(entry.card) && !draft.value.some(item => item.card === entry.card))

async function save(scope: 'own' | 'default') {
  busy.value = true
  try {
    layout.value = await $fetch<DashboardLayoutView>('/api/dashboard/layout', { method: 'PUT', body: { scope, cards: [...draft.value, ...kept()] } })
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
      <AdminTopBar :title="t('app.dashboard.title')">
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
      </AdminTopBar>
    </template>

    <template #body>
      <AdminPage v-if="layoutError && !layout">
        <ListError :error="layoutError" @retry="refresh()" />
      </AdminPage>
      <AdminPage v-else>
        <UAlert
          v-if="sampleTotal > 0"
          color="primary"
          variant="subtle"
          icon="i-lucide-package-open"
          :title="t('app.dashboard.sample.title', { count: sampleTotal })"
          :description="t('app.dashboard.sample.description')"
          class="mb-4"
        >
          <template #actions>
            <UButton
              color="error"
              variant="outline"
              size="sm"
              :loading="removingSample"
              :label="t('app.dashboard.sample.remove')"
              data-testid="dashboard-remove-sample"
              @click="removeSample"
            />
          </template>
        </UAlert>
        <template v-if="customizing">
          <p class="text-sm text-muted">
            {{ t('app.dashboard.customize.intro') }}
          </p>
          <DashboardEditor v-model="draft" :cards="cards" :by-id="byId" />
          <USeparator :label="t('app.dashboard.customize.preview')" />
          <DashboardCards :items="resolve(draft)" />
        </template>
        <DashboardCards v-else :items="items" />
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
