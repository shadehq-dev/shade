<script setup lang="ts">
import { installOrder, preselectedPlugins, type CataloguePackage, type CataloguePurpose, type PluginCatalogue } from '../../shared/catalogue'
import { packageInstallConsent, sandboxInstallConsent, type InstallConsent } from '../../shared/install'
import type { PluginPackageSummary } from '../../shared/packages'
import type { PluginConsent } from '../../shared/untrusted'

definePageMeta({ can: 'plugins.manage' })

/**
 * The first-run plugin step (decision 0011 point 10): what the site is for, from the operator's plugin catalogue. The
 * purposes preselect packages and the admin may change them; each chosen package then goes the way a manual upload of
 * it goes, one at a time, after the ones it requires: a signed server package and a sandbox package through the one
 * install screen (PluginInstallModal), a server package no trusted key signed to approval while approvals are on.
 * Closing the install screen leaves that package out. Skipping, or going through it, ends the step for good.
 */
const { t, locale } = useI18n()
const toast = useToast()

useSeoMeta({ title: () => t('pluginManager.setup.title') })

const { data: catalogue } = await useFetch<PluginCatalogue | null>('/api/plugins/setup')
if (!catalogue.value) await navigateTo('/plugins', { replace: true })

const text = (value: { en: string, nl?: string } | undefined) => (value ? (locale.value === 'nl' ? value.nl ?? value.en : value.en) : '')

/** The packages the step offers: those of a purpose, and those always offered. */
const listed = computed<CataloguePackage[]>(() => {
  const value = catalogue.value
  if (!value) return []
  const names = new Set([...value.purposes.flatMap(purpose => purpose.plugins), ...value.offered])
  return value.packages.filter(item => names.has(item.name))
})

const purposes = ref<string[]>(catalogue.value?.purposes.filter(purpose => purpose.preselected).map(purpose => purpose.id) ?? [])
const chosen = ref<string[]>(catalogue.value ? preselectedPlugins(catalogue.value, purposes.value) : [])

function togglePurpose(purpose: CataloguePurpose, on: boolean) {
  purposes.value = on ? [...purposes.value, purpose.id] : purposes.value.filter(id => id !== purpose.id)
  // A purpose adds its packages, or takes back those no other chosen purpose wants; the admin's own ticks stay.
  const kept = catalogue.value ? new Set(preselectedPlugins(catalogue.value, purposes.value)) : new Set<string>()
  chosen.value = on
    ? [...new Set([...chosen.value, ...purpose.plugins.filter(name => listed.value.some(item => item.name === name))])]
    : chosen.value.filter(name => !purpose.plugins.includes(name) || kept.has(name))
}

function togglePlugin(name: string, on: boolean) {
  chosen.value = on ? [...chosen.value, name] : chosen.value.filter(other => other !== name)
}

/** How each package will arrive, in the words of its install path. */
function arrival(item: CataloguePackage): string {
  if (item.path === 'sandbox') return t('pluginManager.setup.arrives.sandbox')
  if (item.path === 'approval') return t('pluginManager.setup.arrives.approval')
  return t(item.signer === 'trusted' ? 'pluginManager.setup.arrives.trusted' : 'pluginManager.setup.arrives.notTrusted')
}

type Outcome = 'installed' | 'approval' | 'left' | 'failed'
const results = ref<{ name: string, outcome: Outcome, message?: string }[]>([])
const running = ref(false)
const finished = ref(false)
const queue = ref<CataloguePackage[]>([])
const pending = ref<{ item: CataloguePackage, file: unknown, consent: InstallConsent } | null>(null)
const installing = ref(false)

function record(name: string, outcome: Outcome, message?: string) {
  results.value.push({ name, outcome, ...(message ? { message } : {}) })
}

async function finish(skipped: boolean) {
  try {
    await $fetch('/api/plugins/setup/finish', { method: 'POST', body: { skipped } })
  } catch (error) {
    toast.add({ title: t('pluginManager.setup.finishFailed'), description: apiErrorMessage(error), color: 'error' })
    return false
  }
  return true
}

async function skip() {
  if (await finish(true)) await navigateTo('/')
}

function start() {
  const order = installOrder(listed.value, chosen.value)
  queue.value = order.map(name => listed.value.find(item => item.name === name)!)
  results.value = []
  running.value = true
  void next()
}

/** The next package, the way a manual upload of it goes; at the end, the step is over. */
async function next() {
  pending.value = null
  const item = queue.value.shift()
  if (!item) {
    running.value = false
    finished.value = await finish(false)
    return
  }
  try {
    const file = await $fetch<unknown>(`/api/plugins/setup/packages/${encodeURIComponent(item.name)}`)
    if (item.path === 'approval') {
      await $fetch('/api/plugins/approvals', { method: 'POST', body: { file } })
      record(item.name, 'approval')
      return next()
    }
    const consent = item.path === 'sandbox'
      ? sandboxInstallConsent(await $fetch<PluginConsent>('/api/plugins/untrusted/check', { method: 'POST', body: { file } }))
      : packageInstallConsent(await $fetch<PluginPackageSummary>('/api/plugins/packages/check', { method: 'POST', body: { file } }), 'package')
    pending.value = { item, file, consent }
  } catch (error) {
    record(item.name, 'failed', apiErrorMessage(error))
    return next()
  }
}

/** The install screen confirmed: installed as its manual upload would be. */
async function install(accepted: Record<string, { on: boolean }>) {
  if (!pending.value) return
  const { item, file, consent } = pending.value
  installing.value = true
  try {
    if (item.path === 'sandbox') await $fetch('/api/plugins/untrusted', { method: 'POST', body: { file, confirm: consent.name, accepted } })
    else await $fetch('/api/plugins/packages', { method: 'POST', body: { file, acceptTrusted: true, accepted: { capabilities: accepted, uses: consent.uses } } })
    record(item.name, 'installed')
  } catch (error) {
    record(item.name, 'failed', apiErrorMessage(error))
  } finally {
    installing.value = false
  }
  await next()
}

/** The install screen closed: that package is left out. */
async function leaveOut() {
  if (!pending.value || installing.value) return
  record(pending.value.item.name, 'left')
  await next()
}

const outcomeColor = { installed: 'success', approval: 'warning', left: 'neutral', failed: 'error' } as const
</script>

<template>
  <UDashboardPanel id="setup">
    <template #header>
      <UDashboardNavbar :title="t('pluginManager.setup.title')" />
    </template>

    <template #body>
      <AdminPage v-if="catalogue" :intro="t('pluginManager.setup.intro')">
        <template v-if="!finished">
          <fieldset class="flex flex-col gap-3 rounded-xl p-4 ring ring-default" data-testid="setup-purposes">
            <legend class="px-1 font-semibold text-highlighted">
              {{ t('pluginManager.setup.purposes') }}
            </legend>
            <div v-for="purpose in catalogue.purposes" :key="purpose.id" :data-testid="`setup-purpose-${purpose.id}`">
              <UCheckbox
                :model-value="purposes.includes(purpose.id)"
                :label="text(purpose.title)"
                :description="text(purpose.description)"
                :disabled="running"
                @update:model-value="value => togglePurpose(purpose, value === true)"
              />
            </div>
          </fieldset>

          <fieldset class="flex flex-col gap-3 rounded-xl p-4 ring ring-default" data-testid="setup-plugins">
            <legend class="px-1 font-semibold text-highlighted">
              {{ t('pluginManager.setup.plugins') }}
            </legend>
            <p class="text-sm text-muted">
              {{ t('pluginManager.setup.pluginsHelp') }}
            </p>
            <div v-for="item in listed" :key="item.name" :data-testid="`setup-plugin-${item.name}`">
              <UCheckbox
                :model-value="chosen.includes(item.name)"
                :label="`${item.name} ${item.version}`"
                :description="[item.description, arrival(item)].filter(Boolean).join(' ')"
                :disabled="running"
                @update:model-value="value => togglePlugin(item.name, value === true)"
              />
            </div>
          </fieldset>

          <div class="flex flex-wrap justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :label="t('pluginManager.setup.skip')"
              :disabled="running"
              data-testid="setup-skip"
              @click="skip"
            />
            <UButton
              icon="i-lucide-package-plus"
              :label="t('pluginManager.setup.install', { count: chosen.length })"
              :disabled="!chosen.length"
              :loading="running"
              data-testid="setup-install"
              @click="start"
            />
          </div>
        </template>

        <section
          v-if="results.length"
          class="flex flex-col gap-3 rounded-xl p-4 ring ring-default"
          aria-live="polite"
          data-testid="setup-results"
        >
          <h2 class="font-semibold text-highlighted">
            {{ t('pluginManager.setup.results') }}
          </h2>
          <ul class="flex flex-col divide-y divide-default text-sm">
            <li
              v-for="result in results"
              :key="result.name"
              class="flex flex-wrap items-center gap-3 py-2"
              :data-testid="`setup-result-${result.name}`"
            >
              <span class="font-medium text-highlighted">{{ result.name }}</span>
              <UBadge
                :color="outcomeColor[result.outcome]"
                variant="subtle"
                :label="t(`pluginManager.setup.outcome.${result.outcome}`)"
              />
              <span v-if="result.message" class="text-muted">{{ result.message }}</span>
            </li>
          </ul>
        </section>

        <UAlert
          v-if="finished"
          color="primary"
          variant="subtle"
          icon="i-lucide-refresh-cw"
          :title="t('pluginManager.setup.done')"
          :description="t('pluginManager.setup.doneHelp')"
          data-testid="setup-done"
          :actions="[{ label: t('pluginManager.setup.toPlugins'), to: '/plugins' }]"
        />
      </AdminPage>

      <PluginInstallModal
        v-if="pending"
        :key="pending.item.name"
        :consent="pending.consent"
        :name="pending.consent.name"
        :busy="installing"
        @close="leaveOut"
        @confirm="install"
      />
    </template>
  </UDashboardPanel>
</template>
