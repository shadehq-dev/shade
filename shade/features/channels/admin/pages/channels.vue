<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Channel, ChannelCreated, ChannelDelivery, ChannelDeliveryPage, ChannelKind, ChannelTransport } from '../../shared/channels'

/**
 * Channels (decision 0056): the team's chats plugins' messages go to. An admin adds a Slack or Discord channel (its
 * incoming webhook's address), a Matrix room (its server, the room's id and a bot's access token) or a generic webhook
 * (signed, its secret shown once), picks the kinds of message it takes, and sends it a test. Each channel has its
 * delivery log, where a message that did not get through after all its tries is sent again. Admins only
 * (`plugins.manage`): where the plugins' messages go is theirs to decide.
 */

definePageMeta({ can: 'plugins.manage' })
const { t } = useI18n()
useSeoMeta({ title: () => t('channels.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')
const toast = useToast()
const confirm = useConfirm()

const { data: list, error, refresh } = await useFetch<Channel[]>('/api/channels', { default: () => [] })
const { data: kinds } = await useFetch<ChannelKind[]>('/api/channels/kinds', { default: () => [] })

const TRANSPORTS: ChannelTransport[] = ['slack', 'discord', 'matrix', 'webhook']
const transportItems = computed(() => TRANSPORTS.map(value => ({ value, label: t(`channels.transports.${value}`) })))

// ─── adding and changing a channel ──────────────────────────────────────────────────────────────────────────

const formOpen = ref(false)
/** The channel being changed, or null for a new one. */
const editing = ref<Channel | null>(null)
const state = reactive({ name: '', transport: 'slack' as ChannelTransport, url: '', server: '', room: '', token: '', kinds: [] as string[], enabled: true })
/** A new webhook's secret, shown once. */
const created = ref<ChannelCreated | null>(null)
const changedMeanwhile = ref(false)

function openForm(channel: Channel | null) {
  editing.value = channel
  changedMeanwhile.value = false
  created.value = null
  const matrix = channel?.matrix ?? { room: '', server: '' }
  Object.assign(state, channel
    // The secrets are never shown: left empty, they stay as they are.
    ? { name: channel.name, transport: channel.transport, url: channel.transport === 'webhook' ? channel.target : '', server: matrix.server, room: matrix.room, token: '', kinds: [...channel.kinds], enabled: channel.enabled }
    : { name: '', transport: 'slack', url: '', server: '', room: '', token: '', kinds: [], enabled: true })
  formOpen.value = true
}

function toggleKind(key: string, on: boolean) {
  state.kinds = on ? [...new Set([...state.kinds, key])].sort() : state.kinds.filter(kind => kind !== key)
}

const isMatrix = computed(() => state.transport === 'matrix')
/** The address field: a webhook's is shown and always needed; a Slack or Discord address is a secret a change keeps. */
const urlField = computed(() => ({
  required: state.transport === 'webhook' || !editing.value,
  help: editing.value && state.transport !== 'webhook' ? t('channels.fields.keepSecret') : t(`channels.fields.urlHelp.${state.transport}`),
  type: state.transport === 'webhook' ? 'url' as const : 'password' as const
}))
/** Whether a secret may be left out: a change keeps it. */
const keepsSecret = computed(() => !!editing.value)
const complete = computed(() => {
  if (!state.name.trim() || !state.kinds.length) return false
  if (state.transport === 'matrix') return !!state.server.trim() && !!state.room.trim() && (keepsSecret.value || !!state.token.trim())
  if (state.transport === 'webhook') return !!state.url.trim()
  return keepsSecret.value || !!state.url.trim()
})

function bodyOf() {
  const base = { name: state.name.trim(), transport: state.transport, kinds: state.kinds, enabled: state.enabled }
  if (state.transport === 'matrix') return { ...base, server: state.server.trim(), room: state.room.trim(), ...(state.token.trim() ? { token: state.token.trim() } : {}) }
  return { ...base, ...(state.url.trim() ? { url: state.url.trim() } : {}) }
}

const { busy: saving, run: save } = useApiAction(async () => {
  if (editing.value) {
    try {
      await $fetch(`/api/channels/${editing.value.id}`, { method: 'PUT', body: { ...bodyOf(), baseUpdatedAt: editing.value.updatedAt } })
    } catch (error) {
      if (!isChangedMeanwhile(error)) throw error
      changedMeanwhile.value = true
      return
    }
    toast.add({ title: t('channels.saved'), color: 'success' })
    formOpen.value = false
  } else {
    const answer = await $fetch<ChannelCreated>('/api/channels', { method: 'POST', body: bodyOf() })
    if (answer.secret) created.value = answer
    else {
      toast.add({ title: t('channels.saved'), color: 'success' })
      formOpen.value = false
    }
  }
  await refresh()
}, { failed: 'channels.saveFailed' })

async function reloadForm() {
  const id = editing.value?.id
  await refresh()
  const current = list.value.find(channel => channel.id === id)
  if (current) openForm(current)
  else formOpen.value = false
}

async function copySecret() {
  try {
    await navigator.clipboard.writeText(created.value!.secret!)
    toast.add({ title: t('channels.copied'), color: 'success' })
  } catch {
    toast.add({ title: t('channels.copyFailed'), color: 'warning' })
  }
}

async function remove(channel: Channel) {
  const ok = await confirm({
    title: t('channels.removeTitle', { name: channel.name }),
    description: t('channels.removeDescription'),
    confirmLabel: t('channels.remove'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/channels/${channel.id}`, { method: 'DELETE' })
    if (logOf.value?.id === channel.id) logOf.value = null
    await refresh()
    toast.add({ title: t('channels.removed'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('channels.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function sendTest(channel: Channel) {
  try {
    await $fetch(`/api/channels/${channel.id}/test`, { method: 'POST' })
    toast.add({ title: t('channels.testSent'), color: 'success' })
    if (logOf.value?.id === channel.id) await loadLog()
    await refresh()
  } catch (error) {
    toast.add({ title: t('channels.testFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

// ─── the delivery log ────────────────────────────────────────────────────────────────────────────────────────

const logOf = ref<Channel | null>(null)
const log = ref<ChannelDeliveryPage | null>(null)
const logPage = ref(1)
const loadingLog = ref(false)

async function loadLog() {
  if (!logOf.value) return
  loadingLog.value = true
  try {
    log.value = await $fetch<ChannelDeliveryPage>(`/api/channels/${logOf.value.id}/deliveries`, { query: { page: logPage.value } })
  } catch (error) {
    toast.add({ title: t('channels.log.loadFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    loadingLog.value = false
  }
}
function openLog(channel: Channel) {
  logOf.value = channel
  logPage.value = 1
  void loadLog()
}
watch(logPage, () => void loadLog())

async function resend(delivery: ChannelDelivery) {
  try {
    await $fetch(`/api/channels/${logOf.value!.id}/deliveries/${delivery.id}/resend`, { method: 'POST' })
    toast.add({ title: t('channels.log.resent'), color: 'success' })
    await Promise.all([loadLog(), refresh()])
  } catch (error) {
    toast.add({ title: t('channels.log.resendFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const statusColor = { delivered: 'success', failed: 'error', queued: 'neutral', sending: 'neutral' } as const

const columns = computed<TableColumn<Channel>[]>(() => [
  {
    accessorKey: 'name',
    header: t('channels.columns.channel'),
    cell: ({ row }) => h('div', { class: 'flex flex-col gap-0.5 min-w-0' }, [
      h('span', { class: 'font-medium' }, row.original.name),
      h('span', { class: 'text-xs text-muted break-all' }, `${t(`channels.transports.${row.original.transport}`)} · ${row.original.target}`)
    ])
  },
  { accessorKey: 'kinds', header: t('channels.columns.kinds'), cell: ({ row }) => h('span', { class: 'text-sm' }, row.original.kinds.join(', ')) },
  {
    accessorKey: 'lastDelivery',
    header: t('channels.columns.last'),
    cell: ({ row }) => {
      if (!row.original.enabled) return h(UBadge, { color: 'neutral', variant: 'outline' }, () => t('channels.off'))
      const last = row.original.lastDelivery
      return last
        ? h(UBadge, { color: statusColor[last.status], variant: last.status === 'failed' ? 'outline' : 'subtle' }, () => [`${t(`channels.status.${last.status}`)} · `, h(RelativeTime, { value: last.at })])
        : h('span', { class: 'text-muted text-sm' }, t('channels.noneYet'))
    }
  },
  {
    id: 'actions',
    cell: ({ row }) => h('div', { class: 'flex justify-end gap-1' }, [
      h(UButton, { 'label': t('channels.test'), 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('channels.test')}: ${row.original.name}`, 'onClick': () => sendTest(row.original) }),
      h(UButton, { 'label': t('channels.log.open'), 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('channels.log.open')}: ${row.original.name}`, 'onClick': () => openLog(row.original) }),
      h(UButton, { 'label': t('channels.edit'), 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('channels.edit')}: ${row.original.name}`, 'onClick': () => openForm(row.original) }),
      h(UButton, { 'label': t('channels.remove'), 'color': 'error', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('channels.remove')}: ${row.original.name}`, 'onClick': () => remove(row.original) })
    ])
  }
])

const logColumns = computed<TableColumn<ChannelDelivery>[]>(() => [
  { accessorKey: 'createdAt', header: t('channels.log.when'), cell: ({ row }) => h(RelativeTime, { value: row.original.createdAt }) },
  {
    accessorKey: 'title',
    header: t('channels.log.message'),
    cell: ({ row }) => h('div', { class: 'flex flex-col gap-0.5' }, [h('span', { class: 'text-sm' }, row.original.title), h('code', { class: 'text-xs text-muted' }, row.original.kind)])
  },
  {
    accessorKey: 'status',
    header: t('channels.log.status'),
    cell: ({ row }) => h('div', { class: 'flex flex-col items-start gap-1' }, [
      h(UBadge, { color: statusColor[row.original.status], variant: row.original.status === 'failed' ? 'outline' : 'subtle' }, () => t(`channels.status.${row.original.status}`)),
      h('span', { class: 'text-xs text-muted' }, [
        t('channels.log.tries', row.original.attempts),
        row.original.responseStatus ? ` · ${t('channels.log.answered', { status: row.original.responseStatus })}` : '',
        row.original.error ? ` · ${serverMessage(row.original.error)}` : ''
      ].join(''))
    ])
  },
  {
    id: 'actions',
    cell: ({ row }) => row.original.status === 'failed'
      ? h('div', { class: 'text-right' }, h(UButton, { 'label': t('channels.log.resend'), 'size': 'sm', 'variant': 'outline', 'aria-label': `${t('channels.log.resend')}: ${row.original.title}`, 'onClick': () => resend(row.original) }))
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="channels">
    <template #header>
      <UDashboardNavbar :title="t('channels.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            :label="t('channels.add')"
            icon="i-lucide-plus"
            data-testid="channels-add"
            @click="openForm(null)"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UAlert
        icon="i-lucide-info"
        color="neutral"
        variant="subtle"
        :description="t('channels.info')"
      />
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <UTable
        v-else
        :data="list"
        :columns="columns"
        data-testid="channels-list"
      >
        <template #empty>
          <ListEmpty icon="i-lucide-message-square-share" :title="t('channels.empty')" :description="kinds.length ? undefined : t('channels.noKinds')" />
        </template>
      </UTable>

      <section v-if="logOf" class="flex flex-col gap-3" data-testid="channels-log">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-semibold break-all">
            {{ t('channels.log.title', { name: logOf.name }) }}
          </h2>
          <UButton
            :label="t('channels.log.close')"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="logOf = null"
          />
        </div>
        <UTable :data="log?.items ?? []" :columns="logColumns" :loading="loadingLog">
          <template #empty>
            <ListEmpty icon="i-lucide-list" :title="t('channels.log.empty')" />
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

      <UModal v-model:open="formOpen" :title="editing ? t('channels.editTitle') : t('channels.addTitle')">
        <template #body>
          <div v-if="created" class="flex flex-col gap-4" data-testid="channels-secret">
            <UAlert
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              :title="t('channels.copyNow')"
              :description="t('channels.notShownAgain')"
            />
            <UInput
              :model-value="created.secret ?? ''"
              readonly
              class="w-full font-mono"
              :aria-label="t('channels.secret')"
            >
              <template #trailing>
                <UButton
                  icon="i-lucide-copy"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :aria-label="t('channels.copy')"
                  :title="t('channels.copy')"
                  @click="copySecret"
                />
              </template>
            </UInput>
            <UButton :label="t('channels.done')" class="w-fit self-end" @click="formOpen = false" />
          </div>

          <form v-else class="flex flex-col gap-4" @submit.prevent="save">
            <UFormField :label="t('channels.fields.name')" name="name" required>
              <UInput v-model="state.name" class="w-full" data-testid="channels-name" />
            </UFormField>
            <UFormField :label="t('channels.fields.transport')" name="transport" required>
              <USelect
                v-model="state.transport"
                :items="transportItems"
                value-key="value"
                :disabled="!!editing"
                class="w-full"
                data-testid="channels-transport"
              />
            </UFormField>
            <template v-if="isMatrix">
              <UFormField
                :label="t('channels.fields.server')"
                name="server"
                required
                :help="t('channels.fields.serverHelp')"
              >
                <UInput
                  v-model="state.server"
                  type="url"
                  placeholder="https://"
                  class="w-full"
                  data-testid="channels-server"
                />
              </UFormField>
              <UFormField
                :label="t('channels.fields.room')"
                name="room"
                required
                :help="t('channels.fields.roomHelp')"
              >
                <UInput
                  v-model="state.room"
                  placeholder="!abc:example.org"
                  class="w-full"
                  data-testid="channels-room"
                />
              </UFormField>
              <UFormField
                :label="t('channels.fields.token')"
                name="token"
                :required="!editing"
                :help="editing ? t('channels.fields.keepSecret') : t('channels.fields.tokenHelp')"
              >
                <UInput
                  v-model="state.token"
                  type="password"
                  autocomplete="off"
                  class="w-full"
                  data-testid="channels-token"
                />
              </UFormField>
            </template>
            <UFormField
              v-if="!isMatrix"
              :label="t('channels.fields.url')"
              name="url"
              :required="urlField.required"
              :help="urlField.help"
            >
              <UInput
                v-model="state.url"
                :type="urlField.type"
                autocomplete="off"
                placeholder="https://"
                class="w-full"
                data-testid="channels-url"
              />
            </UFormField>
            <fieldset class="flex flex-col gap-2">
              <legend class="mb-1 text-sm font-medium">
                {{ t('channels.fields.kinds') }}
              </legend>
              <p v-if="!kinds.length" class="text-sm text-muted">
                {{ t('channels.noKinds') }}
              </p>
              <UCheckbox
                v-for="kind in kinds"
                :key="kind.key"
                :model-value="state.kinds.includes(kind.key)"
                :label="kind.key"
                :description="kind.description"
                :data-testid="`channels-kind-${kind.key}`"
                @update:model-value="toggleKind(kind.key, $event === true)"
              />
            </fieldset>
            <USwitch v-if="editing" v-model="state.enabled" :label="t('channels.fields.enabled')" />
            <ChangedMeanwhileAlert v-if="changedMeanwhile" test-id="channels-changed" @reload="reloadForm" />
            <div class="flex justify-end gap-2">
              <UButton
                color="neutral"
                variant="ghost"
                :label="t('common.actions.cancel')"
                @click="formOpen = false"
              />
              <UButton
                type="submit"
                :label="editing ? t('channels.save') : t('channels.create')"
                :loading="saving"
                :disabled="!complete || changedMeanwhile"
              />
            </div>
          </form>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
