<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { WebhookDelivery, WebhookEndpoint, WebhookEndpointCreated, WebhookEvent } from '../../shared/webhooks'

/**
 * Outgoing webhooks (decision 0013 point 16): the addresses events go to. An admin adds an address, picks its events
 * from SHADE's own and those the modules that are on send (decision 0014: every event with an external view), an
 * entry's drafts only after ticking Also send drafts, and copies its signing secret,
 * shown once. Each address has its delivery log, where an event that did not get through after all its tries is sent
 * again. Admins only (`packages.manage`): where the modules' data goes is theirs to decide.
 */

definePageMeta({ can: 'packages.manage' })
const { t } = useI18n()
useSeoMeta({ title: () => t('webhooks.title') })

const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')
const toast = useToast()

const { data: endpoints, error, refresh } = await useFetch<WebhookEndpoint[]>('/api/webhooks', { default: () => [] })
const { data: events } = await useFetch<WebhookEvent[]>('/api/webhooks/events', { default: () => [] })
const deliveryLog = useDeliveryLog<WebhookEndpoint, WebhookDelivery>('/api/webhooks', {
  status: status => t(`webhooks.status.${status}`),
  loadFailed: () => t('webhooks.log.loadFailed'),
  resent: () => t('webhooks.log.resent'),
  resendFailed: () => t('webhooks.log.resendFailed'),
  off: () => t('webhooks.off'),
  noneYet: () => t('webhooks.noneYet'),
  tries: count => t('webhooks.log.tries', count),
  answered: status => t('webhooks.log.answered', { status }),
  copied: () => t('webhooks.copied'),
  copyFailed: () => t('webhooks.copyFailed'),
  removeDescription: () => t('webhooks.removeDescription'),
  remove: () => t('webhooks.remove'),
  removed: () => t('webhooks.removed'),
  removeFailed: () => t('webhooks.removeFailed')
}, endpoints, refresh)
const { logOf, log, logPage, loadingLog, openLog, resend, lastDeliveryCell, statusCell, copySecret, remove } = deliveryLog

// ─── adding and changing an address ─────────────────────────────────────────────────────────────────────────

const formOpen = ref(false)
/** The address being changed, or null for a new one. */
const editing = ref<WebhookEndpoint | null>(null)
const state = reactive({ url: '', events: [] as string[], description: '', enabled: true, sendDrafts: false })
/** The events this address has that no module that is on sends now: shown, so they can be taken off. */
const staleEvents = computed(() => state.events.filter(key => !events.value.some(event => event.key === key)))
/** The events the form offers: drafts only while the address takes them. */
const offered = computed(() => events.value.filter(event => !event.drafts || state.sendDrafts))
// Drafts no longer taken: their events go from the choice too.
watch(() => state.sendDrafts, (on) => {
  if (!on) state.events = state.events.filter(key => !events.value.find(event => event.key === key)?.drafts)
})
/** A new address's secret, shown once. */
const created = ref<WebhookEndpointCreated | null>(null)
/** Someone else changed the address since the form was opened (the concurrency pass): saving waits for a reload. */
const changedMeanwhile = ref(false)

function openForm(endpoint: WebhookEndpoint | null) {
  editing.value = endpoint
  changedMeanwhile.value = false
  Object.assign(state, endpoint
    ? { url: endpoint.url, events: [...endpoint.events], description: endpoint.description ?? '', enabled: endpoint.enabled, sendDrafts: endpoint.sendDrafts }
    : { url: '', events: [], description: '', enabled: true, sendDrafts: false })
  created.value = null
  formOpen.value = true
}

function toggleEvent(key: string, on: boolean) {
  state.events = on ? [...new Set([...state.events, key])].sort() : state.events.filter(event => event !== key)
}

const { busy: saving, run: save } = useApiAction(async () => {
  const body = { url: state.url.trim(), events: state.events, description: state.description.trim() || undefined, enabled: state.enabled, sendDrafts: state.sendDrafts }
  if (editing.value) {
    try {
      // With when the address was loaded: a change someone else made since is not overwritten.
      await $fetch(`/api/webhooks/${editing.value.id}`, { method: 'PUT', body: { ...body, baseUpdatedAt: editing.value.updatedAt } })
    } catch (error) {
      if (!isChangedMeanwhile(error)) throw error
      changedMeanwhile.value = true
      return
    }
    toast.add({ title: t('webhooks.saved'), color: 'success' })
    formOpen.value = false
  } else {
    created.value = await $fetch<WebhookEndpointCreated>('/api/webhooks', { method: 'POST', body })
  }
  await refresh()
}, { failed: 'webhooks.saveFailed' })

/** Loads the address as it is now into the form; what was changed here goes. */
/** Loads the address as it is now into the form; what was changed here goes. */
const reloadForm = () => deliveryLog.reloadForm(editing.value?.id, openForm, () => {
  formOpen.value = false
})

const columns = computed<TableColumn<WebhookEndpoint>[]>(() => [
  {
    accessorKey: 'url',
    header: t('webhooks.columns.address'),
    cell: ({ row }) => h('div', { class: 'flex flex-col gap-0.5 min-w-0' }, [
      h('span', { class: 'font-mono text-sm break-all' }, row.original.url),
      row.original.description ? h('span', { class: 'text-xs text-muted' }, row.original.description) : null
    ])
  },
  { accessorKey: 'events', header: t('webhooks.columns.events'), cell: ({ row }) => h('span', { class: 'text-sm' }, row.original.events.join(', ')) },
  {
    accessorKey: 'lastDelivery',
    header: t('webhooks.columns.last'),
    cell: ({ row }) => lastDeliveryCell(row.original)
  },
  {
    id: 'actions',
    cell: ({ row }) => h('div', { class: 'flex justify-end gap-1' }, [
      h(UButton, { 'label': t('webhooks.log.open'), 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('webhooks.log.open')}: ${row.original.url}`, 'onClick': () => openLog(row.original) }),
      h(UButton, { 'label': t('webhooks.edit'), 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('webhooks.edit')}: ${row.original.url}`, 'onClick': () => openForm(row.original) }),
      h(UButton, { 'label': t('webhooks.remove'), 'color': 'error', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('webhooks.remove')}: ${row.original.url}`, 'onClick': () => remove(row.original, t('webhooks.removeTitle', { url: row.original.url })) })
    ])
  }
])

const logColumns = computed<TableColumn<WebhookDelivery>[]>(() => [
  { accessorKey: 'createdAt', header: t('webhooks.log.when'), cell: ({ row }) => h(RelativeTime, { value: row.original.createdAt }) },
  { accessorKey: 'event', header: t('webhooks.log.event'), cell: ({ row }) => h('code', { class: 'text-sm' }, row.original.event) },
  {
    accessorKey: 'status',
    header: t('webhooks.log.status'),
    cell: ({ row }) => statusCell(row.original)
  },
  {
    id: 'actions',
    cell: ({ row }) => row.original.status === 'failed'
      ? h('div', { class: 'text-right' }, h(UButton, { 'label': t('webhooks.log.resend'), 'size': 'sm', 'variant': 'outline', 'aria-label': `${t('webhooks.log.resend')}: ${row.original.event}`, 'onClick': () => resend(row.original) }))
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="webhooks">
    <template #header>
      <AdminTopBar :title="t('webhooks.title')">
        <template #right>
          <UButton
            :label="t('webhooks.add')"
            icon="i-lucide-plus"
            data-testid="webhooks-add"
            @click="openForm(null)"
          />
        </template>
      </AdminTopBar>
    </template>

    <template #body>
      <UAlert
        icon="i-lucide-info"
        color="neutral"
        variant="subtle"
        :description="t('webhooks.info')"
      />
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <UTable
        v-else
        :data="endpoints"
        :columns="columns"
        data-testid="webhooks-list"
      >
        <template #empty>
          <ListEmpty icon="i-lucide-webhook" :title="t('webhooks.empty')" :description="events.length ? undefined : t('webhooks.noEvents')" />
        </template>
      </UTable>

      <section v-if="logOf" class="flex flex-col gap-3" data-testid="webhooks-log">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-semibold break-all">
            {{ t('webhooks.log.title', { url: logOf.url }) }}
          </h2>
          <UButton
            :label="t('webhooks.log.close')"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="logOf = null"
          />
        </div>
        <UTable :data="log?.items ?? []" :columns="logColumns" :loading="loadingLog">
          <template #empty>
            <ListEmpty icon="i-lucide-list" :title="t('webhooks.log.empty')" />
          </template>
        </UTable>
        <UPagination
          v-if="(log?.total ?? 0) > 50"
          v-model:page="logPage"
          :total="log?.total ?? 0"
          :items-per-page="50"
          class="self-end"
        />
      </section>

      <UModal v-model:open="formOpen" :title="editing ? t('webhooks.editTitle') : t('webhooks.addTitle')">
        <template #body>
          <div v-if="created" class="flex flex-col gap-4" data-testid="webhooks-secret">
            <UAlert
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              :title="t('webhooks.copyNow')"
              :description="t('webhooks.notShownAgain')"
            />
            <UInput
              :model-value="created.secret"
              readonly
              class="w-full font-mono"
              :aria-label="t('webhooks.secret')"
            >
              <template #trailing>
                <UButton
                  icon="i-lucide-copy"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :aria-label="t('webhooks.copy')"
                  :title="t('webhooks.copy')"
                  @click="copySecret(created.secret)"
                />
              </template>
            </UInput>
            <p class="text-sm text-muted">
              {{ t('webhooks.howToCheck') }}
            </p>
            <UButton :label="t('webhooks.done')" class="w-fit self-end" @click="formOpen = false" />
          </div>

          <form v-else class="flex flex-col gap-4" @submit.prevent="save">
            <UFormField
              :label="t('webhooks.fields.url')"
              name="url"
              required
              :help="t('webhooks.fields.urlHelp')"
            >
              <UInput
                v-model="state.url"
                type="url"
                placeholder="https://"
                class="w-full"
                data-testid="webhooks-url"
              />
            </UFormField>
            <UFormField :label="t('webhooks.fields.description')" name="description">
              <UInput v-model="state.description" class="w-full" />
            </UFormField>
            <fieldset class="flex flex-col gap-2">
              <legend class="mb-1 text-sm font-medium">
                {{ t('webhooks.fields.events') }}
              </legend>
              <p v-if="!events.length" class="text-sm text-muted">
                {{ t('webhooks.noEvents') }}
              </p>
              <UCheckbox
                v-for="event in offered"
                :key="event.key"
                :model-value="state.events.includes(event.key)"
                :label="event.key"
                :description="event.personal ? `${event.description} ${t('webhooks.personal')}` : event.description"
                :data-testid="`webhooks-event-${event.key}`"
                @update:model-value="toggleEvent(event.key, $event === true)"
              />
              <UCheckbox
                v-for="key in staleEvents"
                :key="key"
                :model-value="true"
                :label="key"
                :description="t('webhooks.staleEvent')"
                :data-testid="`webhooks-event-${key}`"
                @update:model-value="toggleEvent(key, $event === true)"
              />
            </fieldset>
            <div v-if="events.some(event => event.drafts)" class="flex flex-col gap-2">
              <UCheckbox
                v-model="state.sendDrafts"
                :label="t('webhooks.fields.sendDrafts')"
                :description="t('webhooks.fields.sendDraftsHelp')"
                data-testid="webhooks-send-drafts"
              />
              <UAlert
                v-if="state.sendDrafts"
                color="warning"
                variant="subtle"
                icon="i-lucide-triangle-alert"
                :title="t('webhooks.draftsWarning')"
              />
            </div>
            <USwitch v-if="editing" v-model="state.enabled" :label="t('webhooks.fields.enabled')" />
            <ChangedMeanwhileAlert v-if="changedMeanwhile" test-id="webhooks-changed" @reload="reloadForm" />
            <div class="flex justify-end gap-2">
              <UButton
                color="neutral"
                variant="ghost"
                :label="t('common.actions.cancel')"
                @click="formOpen = false"
              />
              <UButton
                type="submit"
                :label="editing ? t('webhooks.save') : t('webhooks.create')"
                :loading="saving"
                :disabled="!state.url || !state.events.length || changedMeanwhile"
              />
            </div>
          </form>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
