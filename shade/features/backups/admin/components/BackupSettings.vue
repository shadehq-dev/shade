<script setup lang="ts">
import type { BackupOverview, BackupRunRow } from '../../shared/backups'

/**
 * Settings card: how backups are doing and when they run (decision 0007 point 9). Shows when the last good backup and the last good
 * restore rehearsal were, the recent runs with how each ended, and the two things an admin sets: when backups run (a cron
 * expression, in the site's time zone) and how many are kept. Saved on its own (PATCH /api/backups, audited). "Back up now" asks
 * the worker for a backup (POST /api/backups/run, audited); it waits while one runs. The bucket, its keys and the encryption
 * key stay on the server (the backup secrets folder or the environment): the card shows the bucket's address and where it
 * is set, never a key. Shown to admins (`errors.read`); saving and backing up need `settings.update`; downloading a backup
 * (`BackupDownloads`, decision 0007 point 10) needs `backups.download`.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const readonly = computed(() => !can('settings.update'))

const { data, refresh } = await useFetch<BackupOverview | null>('/api/backups', { default: () => null })
const form = reactive({ cron: '', daily: 7, weekly: 4, monthly: 6 })
watch(data, (overview) => {
  if (!overview) return
  form.cron = overview.settings.cron
  form.daily = overview.settings.keep.daily
  form.weekly = overview.settings.keep.weekly
  form.monthly = overview.settings.keep.monthly
}, { immediate: true })

const errors = ref<Record<string, string>>({})
const saving = ref(false)
const changed = computed(() => !!data.value && (form.cron.trim() !== data.value.settings.cron
  || form.daily !== data.value.settings.keep.daily || form.weekly !== data.value.settings.keep.weekly || form.monthly !== data.value.settings.keep.monthly))

async function save() {
  saving.value = true
  errors.value = {}
  try {
    data.value = await $fetch<BackupOverview>('/api/backups', { method: 'PATCH', body: { cron: form.cron.trim(), keep: { daily: form.daily, weekly: form.weekly, monthly: form.monthly } } })
    toast.add({ title: t('backups.saved'), color: 'success' })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    errors.value = Object.fromEntries(fieldErrors.map(item => [item.name.replace(/^keep\./, ''), item.message]))
    const unshown = unshownIssueReasons(error, { getErrors: () => (['cron', 'daily', 'weekly', 'monthly'] as const).filter(name => errors.value[name]).map(name => ({ name: name === 'cron' ? name : `keep.${name}` })) })
    if (!fieldErrors.length || unshown.length) toast.add({ title: t('backups.saveFailed'), description: unshown.length ? unshown.join('; ') : apiErrorMessage(error), color: 'error' })
    await refresh()
  } finally {
    saving.value = false
  }
}

function reset() {
  if (!data.value) return
  form.cron = data.value.defaults.cron
  form.daily = data.value.defaults.keep.daily
  form.weekly = data.value.defaults.keep.weekly
  form.monthly = data.value.defaults.keep.monthly
}

// "Back up now": the worker takes the job from its queue, so the card looks again every few seconds until nothing is running.
const asking = ref(false)
async function backUpNow() {
  asking.value = true
  try {
    data.value = await $fetch<BackupOverview>('/api/backups/run', { method: 'POST' })
    toast.add({ title: t('backups.now.asked'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('backups.now.failed'), description: apiErrorMessage(error), color: 'error' })
    await refresh()
  } finally {
    asking.value = false
  }
}
let looking: ReturnType<typeof setInterval> | undefined
watch(() => data.value?.busy, (busy) => {
  clearInterval(looking)
  if (busy) looking = setInterval(() => void refresh(), 4000)
}, { immediate: true })
onBeforeUnmount(() => clearInterval(looking))

/** A run asked for in the admin has `-manual` after its time (the backup's folder name). */
const isManual = (run: BackupRunRow) => run.kind === 'backup' && !!run.backupId?.endsWith('-manual')

const sizeOf = (bytes: number | null) => (bytes === null ? '' : `${(bytes / 1_048_576).toFixed(1)} MB`)
const outcomeColor = (run: BackupRunRow) => (run.outcome === 'ok' ? 'success' : run.outcome === 'failed' ? 'error' : 'neutral')
</script>

<template>
  <UPageCard
    v-if="data"
    :title="t('backups.title')"
    :description="t('backups.description')"
    variant="subtle"
    data-testid="backups-card"
  >
    <div class="flex flex-col gap-4">
      <UAlert
        v-if="!data.status.enabled"
        color="neutral"
        variant="subtle"
        icon="i-lucide-archive"
        :title="t('backups.off.title')"
        :description="t('backups.off.description')"
        data-testid="backups-off"
      />
      <template v-else>
        <dl class="grid gap-3 sm:grid-cols-2" data-testid="backups-status">
          <div>
            <dt class="text-sm text-muted">
              {{ t('backups.lastGoodBackup') }}
            </dt>
            <dd class="font-medium" data-testid="backups-last-good-backup">
              {{ data.status.lastGoodBackupAt ? formatDate(data.status.lastGoodBackupAt) : t('backups.never') }}
            </dd>
          </div>
          <div>
            <dt class="text-sm text-muted">
              {{ t('backups.lastGoodRehearsal') }}
            </dt>
            <dd class="font-medium" data-testid="backups-last-good-rehearsal">
              <template v-if="!data.rehearsalEnabled">
                {{ t('backups.rehearsalOff') }}
              </template>
              <template v-else>
                {{ data.status.lastGoodRehearsalAt ? formatDate(data.status.lastGoodRehearsalAt) : t('backups.never') }}
              </template>
            </dd>
          </div>
          <div v-if="data.target" class="sm:col-span-2">
            <dt class="text-sm text-muted">
              {{ t('backups.target.label') }}
            </dt>
            <dd class="font-medium break-all" data-testid="backups-target">
              {{ data.target.endpoint ? t('backups.target.at', { url: data.target.url, endpoint: data.target.endpoint }) : data.target.url }}
            </dd>
            <dd class="text-sm text-muted" data-testid="backups-target-source">
              {{ t(`backups.target.sources.${data.target.source}`) }}
            </dd>
          </div>
        </dl>
        <div v-if="!readonly" class="flex flex-wrap items-center gap-3">
          <UButton
            :label="data.busy ? t('backups.now.busy') : t('backups.now.label')"
            icon="i-lucide-archive"
            :loading="asking || data.busy"
            :disabled="data.busy"
            data-testid="backups-now"
            @click="backUpNow"
          />
          <span class="text-sm text-muted">{{ t('backups.now.help') }}</span>
        </div>
        <UAlert
          v-if="data.status.lastBackup?.outcome === 'failed'"
          color="error"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="t('backups.lastBackupFailed', { date: formatDate(data.status.lastBackup.at) })"
          :description="data.status.lastBackup.error ?? undefined"
          data-testid="backups-last-backup-failed"
        />
        <UAlert
          v-if="data.status.lastRehearsal?.outcome === 'failed'"
          color="error"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="t('backups.lastRehearsalFailed', { date: formatDate(data.status.lastRehearsal.at) })"
          :description="data.status.lastRehearsal.error ?? undefined"
          data-testid="backups-last-rehearsal-failed"
        />

        <div class="overflow-x-auto">
          <table class="w-full text-left text-sm" data-testid="backups-runs">
            <caption class="sr-only">
              {{ t('backups.runs.caption') }}
            </caption>
            <thead>
              <tr class="border-b border-default text-muted">
                <th scope="col" class="py-2 pe-3 font-medium">
                  {{ t('backups.runs.kind') }}
                </th>
                <th scope="col" class="py-2 pe-3 font-medium">
                  {{ t('backups.runs.started') }}
                </th>
                <th scope="col" class="py-2 pe-3 font-medium">
                  {{ t('backups.runs.outcome') }}
                </th>
                <th scope="col" class="py-2 font-medium">
                  {{ t('backups.runs.backup') }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.runs.length">
                <td colspan="4" class="py-3 text-muted">
                  {{ t('backups.runs.empty') }}
                </td>
              </tr>
              <tr
                v-for="run in data.runs"
                :key="run.id"
                class="border-b border-default last:border-0"
                :data-testid="`backups-run-${run.kind}`"
              >
                <td class="py-2 pe-3">
                  {{ t(`backups.runs.kinds.${run.kind}`) }}
                </td>
                <td class="py-2 pe-3">
                  {{ formatDate(run.startedAt) }}
                </td>
                <td class="py-2 pe-3">
                  <UBadge :color="outcomeColor(run)" variant="subtle">
                    {{ t(`backups.runs.outcomes.${run.outcome}`) }}
                  </UBadge>
                </td>
                <td class="py-2">
                  <span class="font-mono text-xs">{{ run.backupId }}</span>
                  <UBadge
                    v-if="isManual(run)"
                    color="neutral"
                    variant="outline"
                    class="ms-2"
                  >
                    {{ t('backups.runs.manual') }}
                  </UBadge>
                  <span v-if="run.bytes" class="ms-2 text-muted">{{ sizeOf(run.bytes) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <!-- Downloading a backup, still encrypted, after signing in again (decision 0007 point 10); admins only. -->
        <BackupDownloads v-if="can('backups.download')" />
      </template>

      <UFormField
        :label="t('backups.cron.label')"
        :description="t('backups.cron.description')"
        :error="errors.cron"
        :help="t('backups.cron.default', { cron: data.defaults.cron })"
      >
        <UInput
          v-model="form.cron"
          :disabled="readonly"
          class="w-64 font-mono"
          data-testid="backups-cron"
        />
      </UFormField>
      <div class="grid gap-4 sm:grid-cols-3">
        <UFormField :label="t('backups.keep.daily')" :error="errors.daily">
          <UInputNumber
            v-model="form.daily"
            :min="1"
            :max="366"
            :format-options="{ useGrouping: false }"
            :disabled="readonly"
            :aria-label="t('backups.keep.daily')"
            data-testid="backups-keep-daily"
          />
        </UFormField>
        <UFormField :label="t('backups.keep.weekly')" :error="errors.weekly">
          <UInputNumber
            v-model="form.weekly"
            :min="0"
            :max="104"
            :format-options="{ useGrouping: false }"
            :disabled="readonly"
            :aria-label="t('backups.keep.weekly')"
            data-testid="backups-keep-weekly"
          />
        </UFormField>
        <UFormField :label="t('backups.keep.monthly')" :error="errors.monthly">
          <UInputNumber
            v-model="form.monthly"
            :min="0"
            :max="120"
            :format-options="{ useGrouping: false }"
            :disabled="readonly"
            :aria-label="t('backups.keep.monthly')"
            data-testid="backups-keep-monthly"
          />
        </UFormField>
      </div>
      <p class="text-sm text-muted">
        {{ t('backups.keep.help') }}
      </p>
      <div v-if="!readonly" class="flex flex-wrap justify-end gap-2">
        <UButton
          :label="t('backups.reset')"
          color="neutral"
          variant="outline"
          @click="reset"
        />
        <UButton
          :label="t('backups.save')"
          :loading="saving"
          :disabled="!changed"
          data-testid="backups-save"
          @click="save"
        />
      </div>
    </div>
  </UPageCard>
</template>
