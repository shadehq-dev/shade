<script setup lang="ts">
import { countryName } from '../../../locations/shared/index'
import { formatMoney, money } from '../../../money/shared/index'
import { formatVatRate } from '../../shared/index'
import type { OssReport, VatRatesView, VatRateState } from '../../shared/settings'

/**
 * VAT (decision 0002 point 21.6): the business's rates per EU country (the standard and the main reduced rate charged
 * now, the default when the business set its own, a rate waiting for its start date), the VIES switch, and the
 * One-Stop-Shop report per quarter. The team reads it (`settings.read`); admins change it (`settings.update`).
 */

definePageMeta({ can: 'settings.read' })
const { t, locale } = useI18n()
useSeoMeta({ title: () => t('tax.title') })
const can = useCan()
const canChange = computed(() => can('settings.update'))
const toast = useToast()

const { data, error, refresh } = await useFetch<VatRatesView>('/api/tax/rates')

type Kind = 'standard' | 'reduced'
const KINDS: Kind[] = ['standard', 'reduced']
const rate = (value: number) => formatVatRate(value, locale.value)
/** A local date (`2027-01-01`) as a day in the admin's language. */
const day = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString(locale.value === 'en' ? 'en-GB' : locale.value, { dateStyle: 'medium', timeZone: 'UTC' })
const country = (code: string) => countryName(code, locale.value)

// ─── the rates ───────────────────────────────────────────────────────────────────────────────────────────────

/** The rate being changed, with the form's values. */
const editing = ref<{ country: string, kind: Kind, state: VatRateState } | null>(null)
const form = reactive({ rate: 0 as number | undefined, when: 'now' as 'now' | 'later', from: '' })
const busy = ref(false)
/** The earliest start date: tomorrow in the site's time zone. */
const tomorrow = computed(() => {
  if (!data.value) return ''
  const [year, month, date] = data.value.today.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10)
})

function edit(code: string, kind: Kind, state: VatRateState) {
  editing.value = { country: code, kind, state }
  form.rate = state.pending?.rate ?? state.current
  form.when = state.pending ? 'later' : 'now'
  form.from = state.pending?.from ?? tomorrow.value
}

async function change(body: Record<string, unknown>, done: string) {
  if (!editing.value) return
  busy.value = true
  try {
    await $fetch('/api/tax/rates', { method: 'PUT', body: { country: editing.value.country, kind: editing.value.kind, ...body } })
    toast.add({ title: done, color: 'success' })
    editing.value = null
    await refresh()
  } catch (caught) {
    toast.add({ title: t('tax.rates.failed'), description: apiErrorMessage(caught), color: 'error' })
  } finally {
    busy.value = false
  }
}

const save = () => change(form.when === 'now' ? { rate: form.rate ?? null } : { pending: { rate: form.rate, from: form.from } }, t('tax.rates.saved'))
const reset = () => change({ rate: null }, t('tax.rates.resetDone'))
const dropPending = () => change({ pending: null }, t('tax.rates.pendingRemoved'))

// ─── VIES ────────────────────────────────────────────────────────────────────────────────────────────────────

const { busy: switching, run: switchVies } = useApiAction(async (on: boolean) => {
  await $fetch('/api/tax/vies', { method: 'PUT', body: { vies: on } })
  toast.add({ title: on ? t('tax.vies.on') : t('tax.vies.off'), color: 'success' })
  await refresh()
}, { failed: 'tax.vies.failed' })

// ─── the One-Stop-Shop report ────────────────────────────────────────────────────────────────────────────────

/** The quarters to choose from: this one and the seven before it, newest first. */
const quarters = computed(() => {
  const today = data.value?.today ?? new Date().toISOString().slice(0, 10)
  let year = Number(today.slice(0, 4))
  let quarter = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1
  const list: string[] = []
  for (let i = 0; i < 8; i++) {
    list.push(`${year}-Q${quarter}`)
    quarter -= 1
    if (quarter === 0) {
      quarter = 4
      year -= 1
    }
  }
  return list
})
const quarter = ref('')
watch(quarters, (list) => {
  if (!quarter.value) quarter.value = list[0] ?? ''
}, { immediate: true })
const { data: report, error: reportError, status: reportStatus, refresh: refreshReport } = useFetch<OssReport>('/api/tax/oss', { query: { quarter }, watch: [quarter], immediate: !!quarter.value })
const amount = (cents: number) => formatMoney(money(cents, report.value?.currency ?? 'EUR'), locale.value === 'nl' ? 'nl-NL' : 'en-GB')
const csvHref = computed(() => `/api/tax/oss?quarter=${encodeURIComponent(quarter.value)}&format=csv`)
</script>

<template>
  <UDashboardPanel id="vat-rates">
    <template #header>
      <UDashboardNavbar :title="t('tax.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <template v-else-if="data">
        <section class="flex flex-col gap-3" data-testid="tax-vies">
          <h2 class="text-base font-semibold">
            {{ t('tax.vies.title') }}
          </h2>
          <USwitch
            :model-value="data.vies"
            :label="t('tax.vies.label')"
            :description="t('tax.vies.help')"
            :disabled="!canChange || switching"
            @update:model-value="(on: boolean) => switchVies(on)"
          />
        </section>

        <section class="flex flex-col gap-3 text-sm" data-testid="tax-rates">
          <h2 class="text-base font-semibold">
            {{ t('tax.rates.title') }}
          </h2>
          <p class="text-muted">
            {{ t('tax.rates.intro', { date: day(data.asOf), timeZone: data.timeZone }) }}
          </p>
          <div class="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 gap-y-1">
            <span class="font-medium">{{ t('tax.rates.country') }}</span>
            <span v-for="kind in KINDS" :key="kind" class="w-32 font-medium sm:w-48">{{ t(`tax.rates.kinds.${kind}`) }}</span>
            <template v-for="row in data.countries" :key="row.country">
              <span class="border-t border-default py-2">{{ country(row.country) }}</span>
              <div
                v-for="kind in KINDS"
                :key="kind"
                class="flex flex-col items-start border-t border-default py-2"
                :data-testid="`tax-vat-${row.country}-${kind}`"
              >
                <UButton
                  v-if="canChange"
                  variant="link"
                  color="neutral"
                  class="p-0 font-medium"
                  :label="rate(row[kind].current)"
                  :aria-label="`${rate(row[kind].current)}: ${t('tax.rates.change', { kind: t(`tax.rates.kinds.${kind}`), country: country(row.country) })}`"
                  @click="edit(row.country, kind, row[kind])"
                />
                <span v-else class="font-medium">{{ rate(row[kind].current) }}</span>
                <span v-if="row[kind].own !== null" class="text-xs text-muted">{{ t('tax.rates.defaultIs', { rate: rate(row[kind].default) }) }}</span>
                <span v-if="row[kind].pending" class="text-xs text-warning">{{ t('tax.rates.pending', { rate: rate(row[kind].pending!.rate), date: day(row[kind].pending!.from) }) }}</span>
              </div>
            </template>
          </div>
        </section>

        <section class="flex flex-col gap-3 text-sm" data-testid="tax-oss">
          <h2 class="text-base font-semibold">
            {{ t('tax.oss.title') }}
          </h2>
          <p class="text-muted">
            {{ t('tax.oss.intro') }}
          </p>
          <div class="flex flex-wrap items-end gap-2">
            <UFormField :label="t('tax.oss.quarter')" name="quarter">
              <USelect
                v-model="quarter"
                :items="quarters"
                class="w-36"
                data-testid="tax-oss-quarter"
              />
            </UFormField>
            <UButton
              :href="csvHref"
              external
              download
              icon="i-lucide-download"
              color="neutral"
              variant="outline"
              :label="t('tax.oss.download')"
              :disabled="!report?.lines.length"
            />
          </div>
          <ListError v-if="reportError" :error="reportError" @retry="refreshReport()" />
          <p v-else-if="reportStatus !== 'pending' && report && !report.lines.length" class="text-muted">
            {{ t('tax.oss.empty') }}
          </p>
          <table v-else-if="report" class="w-full text-left" data-testid="tax-oss-report">
            <thead>
              <tr class="text-muted">
                <th class="py-1 font-medium">
                  {{ t('tax.oss.country') }}
                </th>
                <th class="py-1 font-medium">
                  {{ t('tax.oss.rate') }}
                </th>
                <th class="py-1 text-right font-medium">
                  {{ t('tax.oss.taxable') }}
                </th>
                <th class="py-1 text-right font-medium">
                  {{ t('tax.oss.vat') }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="line in report.lines" :key="`${line.country}-${line.rate}`" class="border-t border-default">
                <td class="py-2">
                  {{ country(line.country) }}
                </td>
                <td class="py-2">
                  {{ rate(line.rate) }}
                </td>
                <td class="py-2 text-right tabular-nums">
                  {{ amount(line.taxableCents) }}
                </td>
                <td class="py-2 text-right tabular-nums">
                  {{ amount(line.vatCents) }}
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      </template>

      <UModal
        :open="!!editing"
        :title="editing ? t('tax.rates.change', { kind: t(`tax.rates.kinds.${editing.kind}`), country: country(editing.country) }) : ''"
        :description="editing ? t('tax.rates.formHelp', { rate: rate(editing.state.default) }) : ''"
        @update:open="(open: boolean) => { if (!open) editing = null }"
      >
        <template #body>
          <form
            v-if="editing"
            class="flex flex-col gap-4"
            data-testid="tax-vat-form"
            @submit.prevent="save"
          >
            <UFormField :label="t('tax.rates.rate')" :help="t('tax.rates.rateHelp')">
              <UInputNumber
                v-model="form.rate"
                :min="0"
                :max="30"
                :step="0.1"
                :format-options="{ maximumFractionDigits: 1 }"
                class="w-32"
              />
            </UFormField>
            <URadioGroup
              v-model="form.when"
              :legend="t('tax.rates.when')"
              :items="[{ label: t('tax.rates.now'), value: 'now' }, { label: t('tax.rates.later'), value: 'later' }]"
            />
            <UFormField v-if="form.when === 'later'" :label="t('tax.rates.from')" :help="t('tax.rates.fromHelp', { timeZone: data?.timeZone ?? '' })">
              <UInput v-model="form.from" type="date" :min="tomorrow" />
            </UFormField>
            <div class="flex flex-wrap gap-2">
              <UButton type="submit" :label="t('tax.rates.save')" :loading="busy" />
              <UButton
                v-if="editing.state.own !== null"
                color="neutral"
                variant="outline"
                :label="t('tax.rates.reset', { rate: rate(editing.state.default) })"
                :disabled="busy"
                @click="reset"
              />
              <UButton
                v-if="editing.state.pending"
                color="neutral"
                variant="outline"
                :label="t('tax.rates.removePending')"
                :disabled="busy"
                @click="dropPending"
              />
            </div>
          </form>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
