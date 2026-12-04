<script setup lang="ts">
import { MAX_RELEASE_FILE_BYTES, type UpdateNotice, type UpdatePreview, type UpgradeView } from '../../shared'

/**
 * Settings card: updates (decision 0004 point 6, batch UP1). An admin chooses a release file
 * (`shade-<version>.release.json`, attached to each release) to preview what updating this instance to it means: the
 * operator's steps for the releases in between, the migrations it will run, the installed modules that won't run after
 * it, and the background tasks not done (POST /api/upgrades/preview; nothing changes, the preview is audited). Below it,
 * the update history (GET /api/upgrades): each update with its versions, the modules that changed, the migrations
 * applied and the backup taken before them. Above both, the update notice (batch UP3; GET /api/upgrades/notice): when
 * the operator set a feed, whether it lists a newer SHADE; it only tells, nothing is downloaded or installed. Admins
 * only (`upgrades.read`, `upgrades.preview`).
 */
const { t } = useI18n()
const toast = useToast()
const can = useCan()

const { data: history } = await useFetch<UpgradeView[]>('/api/upgrades', { default: () => [] })
const { data: notice } = await useFetch<UpdateNotice>('/api/upgrades/notice')
/** When the feed was last asked, as the notice's lines say it. */
const checked = computed(() => (notice.value?.checkedAt ? formatDate(notice.value.checkedAt) : ''))
const preview = ref<UpdatePreview | null>(null)
const checking = ref(false)
const input = ref<HTMLInputElement | null>(null)

async function chosen(event: Event) {
  const picked = (event.target as HTMLInputElement).files?.[0]
  if (input.value) input.value.value = ''
  if (!picked) return
  if (picked.size > MAX_RELEASE_FILE_BYTES) {
    toast.add({ title: t('upgrades.errors.tooLarge', { kb: MAX_RELEASE_FILE_BYTES / 1024 }), color: 'error' })
    return
  }
  checking.value = true
  try {
    preview.value = await $fetch<UpdatePreview>('/api/upgrades/preview', { method: 'POST', body: { text: await picked.text() } })
  } catch (error) {
    toast.add({ title: t('upgrades.previewFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    checking.value = false
  }
}

/** A module's change in one history row: "shop 1.0.0 → 1.1.0", "installed", "removed". */
const moduleChange = (change: UpgradeView['plugins'][number]) => change.from === null
  ? t('upgrades.history.installed', { name: change.name, version: change.to })
  : change.to === null
    ? t('upgrades.history.removed', { name: change.name, version: change.from })
    : t('upgrades.history.updated', { name: change.name, from: change.from, to: change.to })

const migrationCount = (row: UpgradeView) => row.migrations.core.length + Object.values(row.migrations.plugins).reduce((sum, tags) => sum + tags.length, 0)
</script>

<template>
  <UPageCard
    :title="t('upgrades.title')"
    :description="t('upgrades.description')"
    variant="subtle"
    data-testid="upgrades"
  >
    <section
      v-if="notice"
      class="flex flex-col gap-2 text-sm"
      data-testid="upgrades-notice"
      aria-live="polite"
    >
      <p v-if="!notice.feed" class="text-muted">
        {{ t('upgrades.notice.off') }}
      </p>
      <UAlert
        v-else-if="notice.newer"
        color="info"
        variant="subtle"
        icon="i-lucide-circle-arrow-up"
        :title="t('upgrades.notice.newer', { version: notice.newer.version })"
        :description="notice.newer.date ? t('upgrades.notice.released', { date: formatDay(notice.newer.date) }) : t('upgrades.notice.operator')"
        data-testid="upgrades-notice-newer"
      >
        <template v-if="notice.newer.notes" #actions>
          <UButton
            :to="notice.newer.notes"
            target="_blank"
            rel="noopener noreferrer"
            external
            color="neutral"
            variant="outline"
            size="sm"
            trailing-icon="i-lucide-external-link"
            :label="t('upgrades.notice.notes')"
          />
        </template>
      </UAlert>
      <p v-else-if="notice.problem" class="text-muted" data-testid="upgrades-notice-problem">
        {{ t(`upgrades.notice.problem.${notice.problem}`, { checked }) }}
      </p>
      <p v-else class="text-muted" data-testid="upgrades-notice-current">
        {{ t('upgrades.notice.current', { checked }) }}
      </p>
    </section>

    <section v-if="can('upgrades.preview')" class="flex flex-col gap-3" :aria-labelledby="'upgrades-preview-title'">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 id="upgrades-preview-title" class="text-sm font-medium text-highlighted">
          {{ t('upgrades.preview.title') }}
        </h3>
        <UButton
          icon="i-lucide-file-search"
          :label="t('upgrades.preview.choose')"
          color="neutral"
          variant="outline"
          :loading="checking"
          data-testid="upgrades-choose"
          @click="input?.click()"
        />
        <input
          ref="input"
          type="file"
          accept=".json,application/json"
          class="hidden"
          :aria-label="t('upgrades.preview.choose')"
          data-testid="upgrades-file"
          @change="chosen"
        >
      </div>
      <p v-if="!preview" class="text-sm text-muted">
        {{ t('upgrades.preview.help') }}
      </p>

      <div
        v-else
        class="flex flex-col gap-4 text-sm"
        data-testid="upgrades-preview"
        aria-live="polite"
      >
        <p class="font-medium text-highlighted" data-testid="upgrades-preview-versions">
          {{ t('upgrades.preview.versions', { from: preview.from, to: preview.to }) }}
        </p>
        <UAlert
          v-if="preview.direction !== 'newer'"
          color="neutral"
          variant="subtle"
          icon="i-lucide-info"
          :title="t(`upgrades.preview.direction.${preview.direction}`)"
          data-testid="upgrades-preview-direction"
        />
        <UAlert
          :color="preview.ready ? 'success' : 'warning'"
          variant="subtle"
          :icon="preview.ready ? 'i-lucide-circle-check' : 'i-lucide-triangle-alert'"
          :title="preview.ready ? t('upgrades.preview.ready') : t('upgrades.preview.notReady')"
          data-testid="upgrades-preview-ready"
        />

        <div>
          <h4 class="font-medium text-highlighted">
            {{ t('upgrades.preview.steps') }}
          </h4>
          <p v-if="!preview.steps.length" class="text-muted">
            {{ t('upgrades.preview.noSteps') }}
          </p>
          <ol v-else class="list-decimal ps-5 flex flex-col gap-1" data-testid="upgrades-preview-steps">
            <li v-for="(step, index) in preview.steps" :key="index">
              <span class="text-muted">{{ step.version }}:</span> {{ step.text }}
              <span v-if="step.plugins.length" class="text-muted">{{ t('upgrades.preview.withModules', { plugins: step.plugins.join(', ') }) }}</span>
            </li>
          </ol>
        </div>

        <div>
          <h4 class="font-medium text-highlighted">
            {{ t('upgrades.preview.migrations') }}
          </h4>
          <p v-if="!preview.migrations.length" class="text-muted">
            {{ t('upgrades.preview.noMigrations') }}
          </p>
          <ul v-else class="flex flex-col gap-1" data-testid="upgrades-preview-migrations">
            <li v-for="migration in preview.migrations" :key="migration.tag">
              <code class="break-all">{{ migration.tag }}</code><span v-if="migration.note" class="text-muted">: {{ migration.note }}</span>
            </li>
          </ul>
        </div>

        <div>
          <h4 class="font-medium text-highlighted">
            {{ t('upgrades.preview.plugins') }}
          </h4>
          <p v-if="!preview.plugins.length && !preview.blocking.length" class="text-muted">
            {{ t('upgrades.preview.allModulesRun') }}
          </p>
          <ul v-else class="flex flex-col gap-1" data-testid="upgrades-preview-plugins">
            <li v-for="plugin in preview.plugins" :key="`left-${plugin.name}`">
              <span class="font-medium">{{ plugin.name }} {{ plugin.version }}</span>: {{ plugin.problem }}
            </li>
            <li v-for="block in preview.blocking" :key="`block-${block.plugin}-${block.problem}`">
              <span class="font-medium">{{ block.plugin }} {{ block.version }}</span>: {{ block.problem }}
            </li>
          </ul>
        </div>

        <div v-if="preview.openDataMigrations.length">
          <h4 class="font-medium text-highlighted">
            {{ t('upgrades.preview.openTasks') }}
          </h4>
          <ul class="flex flex-col gap-1" data-testid="upgrades-preview-tasks">
            <li v-for="task in preview.openDataMigrations" :key="task.id">
              <code class="break-all">{{ task.id }}</code>
              <span class="text-muted">{{ task.state ? t(`dataMigrations.states.${task.state}`) : t('upgrades.preview.notStarted') }}</span>
            </li>
          </ul>
        </div>
      </div>
    </section>

    <section class="flex flex-col gap-3" :aria-labelledby="'upgrades-history-title'">
      <h3 id="upgrades-history-title" class="text-sm font-medium text-highlighted">
        {{ t('upgrades.history.title') }}
      </h3>
      <p v-if="!history.length" class="text-sm text-muted">
        {{ t('upgrades.history.none') }}
      </p>
      <ul v-else class="flex flex-col gap-4" data-testid="upgrades-history">
        <li
          v-for="row in history"
          :key="row.id"
          class="flex flex-col gap-1 text-sm"
          :data-testid="`upgrade-${row.id}`"
        >
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-medium text-highlighted">
              {{ row.shadeFrom && row.shadeFrom !== row.shadeTo ? t('upgrades.history.shade', { from: row.shadeFrom, to: row.shadeTo }) : t('upgrades.history.shadeAt', { version: row.shadeTo }) }}
            </span>
            <span class="text-muted">{{ formatDate(row.ranAt) }}</span>
          </div>
          <p v-if="row.plugins.length" class="text-muted">
            {{ row.plugins.map(moduleChange).join(', ') }}
          </p>
          <p class="text-muted">
            {{ t('upgrades.history.migrations', { count: migrationCount(row) }, migrationCount(row)) }}
          </p>
          <p class="text-muted" :data-testid="`upgrade-backup-${row.id}`">
            {{ row.backupId ? t('upgrades.history.backup', { backup: row.backupId }) : t('upgrades.history.noBackup') }}
          </p>
          <TechnicalDetails>
            {{ t('upgrades.history.ranBy', { by: row.ranBy }) }}
            <template v-if="row.migrations.core.length">
              <br>{{ row.migrations.core.join(', ') }}
            </template>
            <template v-for="(tags, plugin) in row.migrations.plugins" :key="plugin">
              <br>{{ plugin }}: {{ tags.join(', ') }}
            </template>
          </TechnicalDetails>
        </li>
      </ul>
    </section>
  </UPageCard>
</template>
