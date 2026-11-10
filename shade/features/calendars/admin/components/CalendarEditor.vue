<script setup lang="ts">
import type { CalendarSettings, OpeningPeriod } from '../../shared/calendars'

/**
 * When a calendar is open (decision 0010), for the admin pages of plugins that book time: opening periods per
 * weekday, slot length, places per slot, notice, how far ahead, and closed days. Emits the whole settings
 * object on save; the plugin's page sends it to its own route. Times are in the site's time zone (`timeZone`).
 */
const props = defineProps<{ settings: CalendarSettings, timeZone?: string, saving?: boolean, disabled?: boolean }>()
const emit = defineEmits<{ save: [settings: CalendarSettings] }>()

const { t } = useI18n()
const state = reactive<CalendarSettings>(structuredClone(toRaw(props.settings)))
watch(() => props.settings, value => Object.assign(state, structuredClone(toRaw(value))))

const days = computed(() => [0, 1, 2, 3, 4, 5, 6].map(index => ({ index, name: t(`calendars.weekdays.${index}`) })))
const newClosed = ref('')

/** Another period fits after the day's last one: at most four, and not after one that ends at 23:59. */
function canAdd(day: number) {
  const periods = state.week[day]!
  return periods.length < 4 && (periods[periods.length - 1]?.to ?? '00:00') < '23:59'
}

function addPeriod(day: number) {
  const periods = state.week[day]!
  const last = periods[periods.length - 1]
  periods.push(last ? { from: last.to, to: last.to < '20:00' ? '21:00' : '23:59' } : { from: '09:00', to: '17:00' })
}

function removePeriod(day: number, index: number) {
  state.week[day]!.splice(index, 1)
}

function addClosed() {
  if (!newClosed.value || state.closed.some(day => day.date === newClosed.value)) return
  state.closed.push({ date: newClosed.value, note: '' })
  state.closed.sort((a, b) => a.date.localeCompare(b.date))
  newClosed.value = ''
}

function save() {
  emit('save', structuredClone(toRaw(state)))
}

const setTime = (period: OpeningPeriod, key: 'from' | 'to', value: string) => {
  period[key] = value
}
</script>

<template>
  <fieldset :disabled="disabled" class="flex flex-col gap-6" data-testid="calendar-editor">
    <section class="flex flex-col gap-2">
      <h3 class="font-medium text-highlighted">
        {{ t('calendars.week') }}
      </h3>
      <p v-if="timeZone" class="text-sm text-muted" data-testid="calendar-time-zone">
        {{ t('calendars.timeZone', { zone: timeZone }) }}
      </p>
      <div
        v-for="day in days"
        :key="day.index"
        class="flex flex-wrap items-center gap-2"
        :data-testid="`calendar-day-${day.index}`"
      >
        <span class="w-28 text-sm">{{ day.name }}</span>
        <span v-if="!state.week[day.index]!.length" class="text-sm text-muted">{{ t('calendars.closedDay') }}</span>
        <span v-for="(period, index) in state.week[day.index]" :key="index" class="flex items-center gap-1">
          <UInput
            :model-value="period.from"
            type="time"
            size="sm"
            :aria-label="t('calendars.opens', { day: day.name })"
            @update:model-value="setTime(period, 'from', String($event))"
          />
          <span class="text-muted">–</span>
          <UInput
            :model-value="period.to"
            type="time"
            size="sm"
            :aria-label="t('calendars.closes', { day: day.name })"
            @update:model-value="setTime(period, 'to', String($event))"
          />
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="t('calendars.removePeriod', { day: day.name })"
            :title="t('calendars.removePeriod', { day: day.name })"
            @click="removePeriod(day.index, index)"
          />
        </span>
        <UButton
          v-if="canAdd(day.index)"
          icon="i-lucide-plus"
          color="neutral"
          variant="ghost"
          size="sm"
          :label="state.week[day.index]!.length ? undefined : t('calendars.open')"
          :aria-label="t('calendars.addPeriod', { day: day.name })"
          @click="addPeriod(day.index)"
        />
      </div>
    </section>

    <section class="grid gap-4 sm:grid-cols-2">
      <UFormField :label="t('calendars.slotMinutes')" :help="t('calendars.slotMinutesHelp')">
        <UInputNumber
          v-model="state.slotMinutes"
          :min="5"
          :max="480"
          :step="5"
        />
      </UFormField>
      <UFormField :label="t('calendars.capacity')" :help="t('calendars.capacityHelp')">
        <UInputNumber v-model="state.capacity" :min="1" :max="100" />
      </UFormField>
      <UFormField :label="t('calendars.buffer')" :help="t('calendars.bufferHelp')">
        <UInputNumber
          v-model="state.bufferMinutes"
          :min="0"
          :max="240"
          :step="5"
        />
      </UFormField>
      <UFormField :label="t('calendars.notice')" :help="t('calendars.noticeHelp')">
        <UInputNumber
          v-model="state.noticeMinutes"
          :min="0"
          :max="43200"
          :step="30"
        />
      </UFormField>
      <UFormField :label="t('calendars.daysAhead')">
        <UInputNumber v-model="state.daysAhead" :min="1" :max="365" />
      </UFormField>
    </section>

    <section class="flex flex-col gap-2">
      <h3 class="font-medium text-highlighted">
        {{ t('calendars.closedDays') }}
      </h3>
      <p class="text-sm text-muted">
        {{ t('calendars.closedDaysHelp') }}
      </p>
      <div v-for="(day, index) in state.closed" :key="day.date" class="flex items-center gap-2">
        <span class="w-28 font-mono text-sm">{{ day.date }}</span>
        <UInput
          v-model="day.note"
          size="sm"
          :placeholder="t('calendars.closedNote')"
          :aria-label="t('calendars.closedNoteFor', { date: day.date })"
          class="flex-1"
        />
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          :aria-label="t('calendars.removeClosed', { date: day.date })"
          :title="t('calendars.removeClosed', { date: day.date })"
          @click="state.closed.splice(index, 1)"
        />
      </div>
      <div class="flex gap-2">
        <UInput
          v-model="newClosed"
          type="date"
          size="sm"
          :aria-label="t('calendars.closedDate')"
        />
        <UButton
          :label="t('calendars.addClosed')"
          color="neutral"
          variant="outline"
          size="sm"
          :disabled="!newClosed"
          @click="addClosed"
        />
      </div>
    </section>

    <UButton
      :label="t('calendars.save')"
      class="w-fit"
      :loading="saving"
      @click="save"
    />
  </fieldset>
</template>
