<script setup lang="ts">
import type { SystemStatus } from '../../shared/status'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'errors.read' })

/**
 * The System status page (decision 0019 point 11.8): background work, the queues with their waiting and given-up jobs,
 * the database and storage size, the last backup and today's emails, in one read (`GET /api/status`). Admins only. It
 * changes nothing; Refresh reads again.
 */
const { t, n } = useI18n()
useSeoMeta({ title: () => t('status.title') })

const { data: status, error, refresh, status: loading } = await useFetch<SystemStatus>('/api/status')

const bytes = (value: number) => (value >= 1024 ** 3 ? `${n(value / 1024 ** 3, { maximumFractionDigits: 1 })} GB` : `${n(value / 1024 ** 2, { maximumFractionDigits: 1 })} MB`)
const space = (used: number, max: number | null) => (max === null ? t('status.space.noLimit', { used: bytes(used) }) : t('status.space.of', { used: bytes(used), max: bytes(max) }))
const percent = (used: number, max: number) => Math.min(100, Math.round((used / max) * 100))
const barColor = (used: number, max: number) => (used >= max ? 'error' : used >= max * 0.8 ? 'warning' : 'primary')
</script>

<template>
  <UDashboardPanel id="status">
    <template #header>
      <UDashboardNavbar :title="t('status.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="outline"
            :label="t('status.refresh')"
            :loading="loading === 'pending'"
            data-testid="status-refresh"
            @click="refresh()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage v-if="error">
        <ListError :error="error" @retry="refresh()" />
      </AdminPage>
      <AdminPage v-else-if="status" data-testid="status">
        <p class="text-sm text-muted">
          {{ t('status.intro') }}
        </p>

        <div class="grid gap-4 lg:grid-cols-2">
          <UPageCard :title="t('status.worker.title')" variant="subtle" data-testid="status-worker">
            <div class="flex flex-col gap-2 text-sm">
              <UBadge
                class="self-start"
                :label="status.worker.running ? t('status.worker.running') : t('status.worker.stopped')"
                :color="status.worker.running ? 'success' : 'error'"
                variant="subtle"
              />
              <p v-if="status.worker.lastSeenAt && status.worker.worker" class="text-muted">
                {{ t('status.worker.lastSeen', { when: timeAgo(status.worker.lastSeenAt), worker: status.worker.worker }) }}
              </p>
              <p v-else-if="status.worker.running" class="text-muted">
                {{ t('status.worker.here') }}
              </p>
              <p v-else class="text-error">
                {{ t('status.worker.never') }}
              </p>
            </div>
          </UPageCard>

          <UPageCard :title="t('status.backups.title')" variant="subtle" data-testid="status-backups">
            <div class="flex flex-col gap-2 text-sm">
              <p v-if="!status.backups.enabled" class="text-muted">
                {{ t('status.backups.off') }}
              </p>
              <template v-else>
                <template v-if="status.backups.last">
                  <UBadge
                    class="self-start"
                    :label="status.backups.last.outcome === 'ok' ? t('status.backups.ok') : t('status.backups.failed')"
                    :color="status.backups.last.outcome === 'ok' ? 'success' : 'error'"
                    variant="subtle"
                  />
                  <p class="text-muted">
                    {{ t('status.backups.at', { when: formatDate(status.backups.last.at) }) }}
                  </p>
                  <p v-if="status.backups.last.error" class="text-error">
                    {{ status.backups.last.error }}
                  </p>
                  <p v-if="status.backups.last.outcome !== 'ok' && status.backups.lastGoodAt" class="text-muted">
                    {{ t('status.backups.lastGood', { when: formatDate(status.backups.lastGoodAt) }) }}
                  </p>
                </template>
                <p v-else class="text-muted">
                  {{ t('status.backups.none') }}
                </p>
                <UAlert
                  v-if="status.backups.stale"
                  color="warning"
                  variant="subtle"
                  icon="i-lucide-triangle-alert"
                  :description="t('status.backups.stale')"
                  data-testid="status-backups-stale"
                />
              </template>
              <ULink to="/settings#backups" class="self-start underline">
                {{ t('status.backups.settings') }}
              </ULink>
            </div>
          </UPageCard>

          <UPageCard
            :title="t('status.space.title')"
            :description="t('status.space.help')"
            variant="subtle"
            data-testid="status-space"
          >
            <ul class="flex flex-col gap-4 text-sm">
              <li
                v-for="part in (['database', 'storage'] as const)"
                :key="part"
                class="flex flex-col gap-1"
                :data-testid="`status-space-${part}`"
              >
                <div class="flex flex-wrap items-baseline justify-between gap-2">
                  <span class="font-medium text-highlighted">
                    {{ t(`status.space.${part}`) }}
                  </span>
                  <span class="text-muted">
                    {{ space(status[part].bytes, status[part].maxBytes) }}
                  </span>
                </div>
                <UProgress
                  v-if="status[part].maxBytes !== null"
                  :model-value="percent(status[part].bytes, status[part].maxBytes)"
                  :color="barColor(status[part].bytes, status[part].maxBytes)"
                  size="sm"
                  :aria-label="t(`status.space.${part}`)"
                />
              </li>
            </ul>
          </UPageCard>

          <UPageCard
            :title="t('status.emails.title')"
            :description="t('status.emails.help')"
            variant="subtle"
            data-testid="status-emails"
          >
            <dl class="grid grid-cols-2 gap-4 text-sm">
              <div class="flex flex-col gap-1">
                <dt class="text-muted">
                  {{ t('status.emails.sent') }}
                </dt>
                <dd class="text-2xl font-semibold text-highlighted" data-testid="status-emails-sent">
                  {{ n(status.emails.sent) }}
                </dd>
              </div>
              <div class="flex flex-col gap-1">
                <dt class="text-muted">
                  {{ t('status.emails.bounced') }}
                </dt>
                <dd class="text-2xl font-semibold" :class="status.emails.bounced ? 'text-warning' : 'text-highlighted'" data-testid="status-emails-bounced">
                  {{ n(status.emails.bounced) }}
                </dd>
              </div>
            </dl>
          </UPageCard>
        </div>

        <UPageCard
          :title="t('status.queues.title')"
          :description="t('status.queues.help')"
          variant="subtle"
          data-testid="status-queues"
        >
          <ul v-if="status.queues.length" class="divide-y divide-default text-sm">
            <li
              v-for="queue in status.queues"
              :key="queue.queue"
              class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
              :data-testid="`status-queue-${queue.queue}`"
            >
              <code class="min-w-0 break-all text-highlighted">{{ queue.queue }}</code>
              <span class="flex flex-wrap gap-x-3 gap-y-1 text-muted">
                <span>{{ t('status.queues.waiting', { count: n(queue.waiting) }) }}</span>
                <span v-if="queue.oldestDueAt" :title="formatDate(queue.oldestDueAt)">{{ t('status.queues.oldest', { when: timeAgo(queue.oldestDueAt) }) }}</span>
                <span :class="queue.failed ? 'text-error' : ''">{{ t('status.queues.failed', { count: n(queue.failed) }) }}</span>
              </span>
            </li>
          </ul>
          <p v-else class="text-sm text-muted">
            {{ t('status.queues.none') }}
          </p>
        </UPageCard>

        <p class="text-xs text-muted">
          {{ t('status.collectedAt', { when: formatDate(status.at) }) }}
        </p>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
