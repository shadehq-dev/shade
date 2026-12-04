<script setup lang="ts">
import { RECURRENCES, type OpeningPeriod, type TimeException, type TimeRules } from '../../shared/time-rules'

/**
 * The opening-hours field (decision 0002 point 21.4), for modules' admin screens: opening periods per weekday and the
 * exceptions that close a day or open it at other times, once or recurring. Edits the rules in place (`v-model`);
 * the module's screen saves them through its own route. Times are in the site's time zone (`timeZone`).
 */
const rules = defineModel<TimeRules>({ required: true })
defineProps<{ timeZone?: string, disabled?: boolean }>()

const { t } = useI18n()
const days = computed(() => [0, 1, 2, 3, 4, 5, 6].map(index => ({ index, name: t(`timeRules.weekdays.${index}`) })))
const recurrences = computed(() => RECURRENCES.map(value => ({ value, label: t(`timeRules.every.${value}`) })))
const kinds = computed(() => (['closed', 'open'] as const).map(value => ({ value, label: t(`timeRules.kinds.${value}`) })))
const newDate = ref('')

/** Another period fits after the last one: at most four, and not after one that ends at 23:59. */
const canAdd = (periods: OpeningPeriod[]) => periods.length < 4 && (periods[periods.length - 1]?.to ?? '00:00') < '23:59'

function addPeriod(periods: OpeningPeriod[]) {
  const last = periods[periods.length - 1]
  periods.push(last ? { from: last.to, to: last.to < '20:00' ? '21:00' : '23:59' } : { from: '09:00', to: '17:00' })
}

const setTime = (period: OpeningPeriod, key: 'from' | 'to', value: string) => {
  period[key] = value
}

function addException() {
  if (!newDate.value) return
  rules.value.exceptions.push({ kind: 'closed', date: newDate.value, every: 'once', periods: [], note: '' })
  rules.value.exceptions.sort((a, b) => a.date.localeCompare(b.date))
  newDate.value = ''
}

/** An opening needs its hours; a closing has none. */
function setKind(exception: TimeException, kind: TimeException['kind']) {
  exception.kind = kind
  exception.periods = kind === 'open' ? [{ from: '09:00', to: '17:00' }] : []
}

const setUntil = (exception: TimeException, value: string) => {
  if (value) exception.until = value
  else delete exception.until
}
</script>

<template>
  <fieldset :disabled="disabled" class="flex flex-col gap-6" data-testid="opening-hours-field">
    <section class="flex flex-col gap-2">
      <h3 class="font-medium text-highlighted">
        {{ t('timeRules.week') }}
      </h3>
      <p v-if="timeZone" class="text-sm text-muted" data-testid="opening-hours-time-zone">
        {{ t('timeRules.timeZone', { zone: timeZone }) }}
      </p>
      <div
        v-for="day in days"
        :key="day.index"
        class="flex flex-wrap items-center gap-2"
        :data-testid="`opening-hours-day-${day.index}`"
      >
        <span class="w-28 text-sm">{{ day.name }}</span>
        <span v-if="!rules.week[day.index]!.length" class="text-sm text-muted">{{ t('timeRules.closedDay') }}</span>
        <span v-for="(period, index) in rules.week[day.index]" :key="index" class="flex items-center gap-1">
          <UInput
            :model-value="period.from"
            type="time"
            size="sm"
            :aria-label="t('timeRules.opens', { day: day.name })"
            @update:model-value="setTime(period, 'from', String($event))"
          />
          <span class="text-muted">–</span>
          <UInput
            :model-value="period.to"
            type="time"
            size="sm"
            :aria-label="t('timeRules.closes', { day: day.name })"
            @update:model-value="setTime(period, 'to', String($event))"
          />
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="t('timeRules.removePeriod', { day: day.name })"
            :title="t('timeRules.removePeriod', { day: day.name })"
            @click="rules.week[day.index]!.splice(index, 1)"
          />
        </span>
        <UButton
          v-if="canAdd(rules.week[day.index]!)"
          icon="i-lucide-plus"
          color="neutral"
          variant="ghost"
          size="sm"
          :label="rules.week[day.index]!.length ? undefined : t('timeRules.open')"
          :aria-label="t('timeRules.addPeriod', { day: day.name })"
          @click="addPeriod(rules.week[day.index]!)"
        />
      </div>
    </section>

    <section class="flex flex-col gap-2">
      <h3 class="font-medium text-highlighted">
        {{ t('timeRules.exceptions') }}
      </h3>
      <p class="text-sm text-muted">
        {{ t('timeRules.exceptionsHelp') }}
      </p>
      <div
        v-for="(exception, index) in rules.exceptions"
        :key="`${exception.date}-${index}`"
        class="flex flex-col gap-2 rounded-lg border border-default p-3"
        :data-testid="`opening-hours-exception-${index}`"
      >
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-mono text-sm">{{ exception.date }}</span>
          <USelect
            :model-value="exception.kind"
            :items="kinds"
            size="sm"
            :aria-label="t('timeRules.kindFor', { date: exception.date })"
            @update:model-value="setKind(exception, $event as TimeException['kind'])"
          />
          <USelect
            v-model="exception.every"
            :items="recurrences"
            size="sm"
            :aria-label="t('timeRules.everyFor', { date: exception.date })"
          />
          <UInput
            :model-value="exception.until ?? ''"
            type="date"
            size="sm"
            :aria-label="t('timeRules.untilFor', { date: exception.date })"
            @update:model-value="setUntil(exception, String($event))"
          />
          <UInput
            v-model="exception.note"
            size="sm"
            :placeholder="t('timeRules.note')"
            :aria-label="t('timeRules.noteFor', { date: exception.date })"
            class="min-w-40 flex-1"
          />
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="t('timeRules.removeException', { date: exception.date })"
            :title="t('timeRules.removeException', { date: exception.date })"
            @click="rules.exceptions.splice(index, 1)"
          />
        </div>
        <div v-if="exception.kind === 'open'" class="flex flex-wrap items-center gap-2">
          <span v-for="(period, at) in exception.periods" :key="at" class="flex items-center gap-1">
            <UInput
              :model-value="period.from"
              type="time"
              size="sm"
              :aria-label="t('timeRules.opens', { day: exception.date })"
              @update:model-value="setTime(period, 'from', String($event))"
            />
            <span class="text-muted">–</span>
            <UInput
              :model-value="period.to"
              type="time"
              size="sm"
              :aria-label="t('timeRules.closes', { day: exception.date })"
              @update:model-value="setTime(period, 'to', String($event))"
            />
            <UButton
              v-if="exception.periods.length > 1"
              icon="i-lucide-x"
              color="neutral"
              variant="ghost"
              size="sm"
              :aria-label="t('timeRules.removePeriod', { day: exception.date })"
              @click="exception.periods.splice(at, 1)"
            />
          </span>
          <UButton
            v-if="canAdd(exception.periods)"
            icon="i-lucide-plus"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="t('timeRules.addPeriod', { day: exception.date })"
            @click="addPeriod(exception.periods)"
          />
        </div>
      </div>
      <div class="flex gap-2">
        <UInput
          v-model="newDate"
          type="date"
          size="sm"
          :aria-label="t('timeRules.exceptionDate')"
        />
        <UButton
          :label="t('timeRules.addException')"
          color="neutral"
          variant="outline"
          size="sm"
          :disabled="!newDate"
          @click="addException"
        />
      </div>
    </section>
  </fieldset>
</template>
