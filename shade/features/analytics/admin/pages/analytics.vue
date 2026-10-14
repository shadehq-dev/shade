<script setup lang="ts">
import type { AnalyticsReport, AnalyticsSite } from '../../shared/analytics'

/**
 * Site analytics (decision 0012): page views and visitors per day, the most visited pages and the sites visitors
 * came from. Counted by SHADE itself, without cookies, so the site needs no cookie banner for it. Admins switch
 * it on; the site then rebuilds with the counting script. Other sites can be counted too (decision 0041): registered
 * here with their address, they get a script tag; the picker shows one site at a time.
 */
const { t, locale } = useI18n()
const can = useCan()
const toast = useToast()
useSeoMeta({ title: () => t('analytics.title') })

const days = ref<7 | 30 | 90>(30)
/** `own` for SHADE's own site, else a registered site's id. */
const site = ref('own')
const { data: report, refresh } = await useFetch<AnalyticsReport>('/api/analytics', { query: computed(() => ({ days: days.value, ...(site.value === 'own' ? {} : { site: site.value }) })) })
const { data: sites, refresh: refreshSites } = await useFetch<AnalyticsSite[]>('/api/analytics/sites', { default: () => [] })
const siteItems = computed(() => [{ label: t('analytics.sites.own'), value: 'own' }, ...sites.value.map(item => ({ label: item.name, value: item.id }))])

const adding = ref(false)
const newSite = reactive({ name: '', address: '' })
async function addSite() {
  try {
    const created = await $fetch<AnalyticsSite>('/api/analytics/sites', { method: 'POST', body: { ...newSite } })
    adding.value = false
    Object.assign(newSite, { name: '', address: '' })
    await refreshSites()
    toast.add({ title: t('analytics.sites.added', { name: created.name }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('analytics.sites.addFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
const confirm = useConfirm()
async function removeSite(item: AnalyticsSite) {
  const ok = await confirm({ title: t('analytics.sites.removeTitle', { name: item.name }), description: t('analytics.sites.removeDescription'), confirmLabel: t('common.actions.delete'), danger: true })
  if (!ok) return
  await $fetch(`/api/analytics/sites/${item.id}`, { method: 'DELETE' })
  if (site.value === item.id) site.value = 'own'
  await refreshSites()
}
async function copy(text: string) {
  await navigator.clipboard.writeText(text)
  toast.add({ title: t('analytics.sites.copied'), color: 'success' })
}

async function setEnabled(enabled: boolean) {
  try {
    await $fetch('/api/analytics/settings', { method: 'PUT', body: { enabled } })
    await refresh()
    toast.add({ title: enabled ? t('analytics.switchedOn') : t('analytics.switchedOff'), description: t('analytics.rebuilds'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('analytics.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const dayLabel = (day: string) => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
const highest = computed(() => Math.max(1, ...(report.value?.daily ?? []).map(row => row.views)))
const periods = computed(() => [7, 30, 90].map(value => ({ label: t('analytics.days', { count: value }), value })))
</script>

<template>
  <UDashboardPanel id="analytics">
    <template #header>
      <UDashboardNavbar :title="t('analytics.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <USelect
            v-if="sites.length"
            v-model="site"
            :items="siteItems"
            value-key="value"
            :aria-label="t('analytics.sites.pick')"
            class="w-44"
          />
          <USelect
            v-model="days"
            :items="periods"
            value-key="value"
            :aria-label="t('analytics.period')"
            class="w-36"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="report" class="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <UPageCard
          v-if="!report.site"
          :title="t('analytics.counting')"
          :description="t('analytics.intro')"
          variant="subtle"
        >
          <USwitch
            :model-value="report.enabled"
            :label="t('analytics.on')"
            :disabled="!can('settings.update')"
            @update:model-value="setEnabled($event)"
          />
        </UPageCard>

        <div class="grid gap-4 sm:grid-cols-2">
          <UPageCard variant="subtle">
            <p class="text-sm text-muted">
              {{ t('analytics.views') }}
            </p>
            <p class="text-3xl font-semibold text-highlighted" data-testid="analytics-views">
              {{ number(report.totals.views) }}
            </p>
          </UPageCard>
          <UPageCard variant="subtle">
            <p class="text-sm text-muted">
              {{ t('analytics.visitors') }}
            </p>
            <p class="text-3xl font-semibold text-highlighted" data-testid="analytics-visitors">
              {{ number(report.totals.visitors) }}
            </p>
            <p class="text-xs text-muted">
              {{ t('analytics.visitorsHelp') }}
            </p>
          </UPageCard>
        </div>

        <section class="flex flex-col gap-2">
          <h2 class="font-semibold text-highlighted">
            {{ t('analytics.perDay') }}
          </h2>
          <div class="flex h-40 items-end gap-px rounded-md border border-default p-2" role="img" :aria-label="t('analytics.chart', { days: report.days })">
            <div
              v-for="row in report.daily"
              :key="row.day"
              class="flex-1 rounded-t-sm bg-primary/70"
              :style="{ height: `${Math.max(2, (row.views / highest) * 100)}%` }"
              :title="`${dayLabel(row.day)}: ${number(row.views)} ${t('analytics.viewsShort')}, ${number(row.visitors)} ${t('analytics.visitorsShort')}`"
            />
          </div>
          <div class="flex justify-between text-xs text-muted">
            <span>{{ dayLabel(report.daily[0]!.day) }}</span>
            <span>{{ dayLabel(report.daily[report.daily.length - 1]!.day) }}</span>
          </div>
        </section>

        <div class="grid gap-6 lg:grid-cols-2">
          <section class="flex flex-col gap-2">
            <h2 class="font-semibold text-highlighted">
              {{ t('analytics.pages') }}
            </h2>
            <table class="w-full text-sm" data-testid="analytics-pages">
              <thead class="text-left text-muted">
                <tr>
                  <th class="py-1 font-normal">
                    {{ t('analytics.page') }}
                  </th>
                  <th class="py-1 text-right font-normal">
                    {{ t('analytics.viewsShort') }}
                  </th>
                  <th class="py-1 text-right font-normal" :title="t('analytics.visitorsHelp')">
                    {{ t('analytics.visitorsShort') }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in report.pages" :key="row.path" class="border-t border-default">
                  <td class="truncate py-1 font-mono">
                    {{ row.path }}
                  </td>
                  <td class="py-1 text-right">
                    {{ number(row.views) }}
                  </td>
                  <td class="py-1 text-right">
                    {{ number(row.visitors) }}
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-if="!report.pages.length" class="text-sm text-muted">
              {{ t('analytics.empty') }}
            </p>
          </section>
          <section class="flex flex-col gap-2">
            <h2 class="font-semibold text-highlighted">
              {{ t('analytics.referrers') }}
            </h2>
            <ul class="flex flex-col text-sm">
              <li v-for="row in report.referrers" :key="row.host" class="flex justify-between border-t border-default py-1">
                <span>{{ row.host }}</span>
                <span>{{ number(row.views) }}</span>
              </li>
            </ul>
            <p v-if="!report.referrers.length" class="text-sm text-muted">
              {{ t('analytics.noReferrers') }}
            </p>
          </section>
        </div>

        <!-- Other sites (decision 0041): counted with a script tag, only from their own address. -->
        <UPageCard
          :title="t('analytics.sites.title')"
          :description="t('analytics.sites.intro')"
          variant="subtle"
          data-testid="analytics-sites"
        >
          <ul v-if="sites.length" class="flex flex-col gap-3">
            <li v-for="item in sites" :key="item.id" class="flex flex-col gap-1 border-t border-default pt-3 first:border-0 first:pt-0">
              <div class="flex items-center gap-2">
                <span class="font-medium text-highlighted">{{ item.name }}</span>
                <span class="text-xs text-muted">{{ item.origin }}</span>
                <UButton
                  v-if="can('settings.update')"
                  class="ms-auto"
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-trash-2"
                  :aria-label="t('analytics.sites.remove', { name: item.name })"
                  @click="removeSite(item)"
                />
              </div>
              <div class="flex items-center gap-2">
                <code class="flex-1 truncate rounded bg-elevated px-2 py-1 text-xs" :data-testid="`analytics-snippet-${item.id}`">{{ item.snippet }}</code>
                <UButton
                  color="neutral"
                  variant="outline"
                  size="sm"
                  icon="i-lucide-copy"
                  :label="t('analytics.sites.copy')"
                  @click="copy(item.snippet)"
                />
              </div>
              <p class="text-xs text-muted">
                {{ item.lastHitAt ? t('analytics.sites.lastHit', { when: new Date(item.lastHitAt).toLocaleString(locale) }) : t('analytics.sites.noHits') }}
              </p>
            </li>
          </ul>
          <form v-if="adding" class="flex flex-col gap-3 sm:flex-row sm:items-end" @submit.prevent="addSite">
            <UFormField :label="t('analytics.sites.name')" name="name" class="flex-1">
              <UInput v-model="newSite.name" class="w-full" />
            </UFormField>
            <UFormField :label="t('analytics.sites.address')" name="address" class="flex-1">
              <UInput v-model="newSite.address" placeholder="https://www.example.com" class="w-full" />
            </UFormField>
            <UButton type="submit" :label="t('analytics.sites.add')" />
          </form>
          <UButton
            v-else-if="can('settings.update')"
            class="self-start"
            color="neutral"
            variant="outline"
            icon="i-lucide-plus"
            :label="t('analytics.sites.new')"
            @click="adding = true"
          />
        </UPageCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
