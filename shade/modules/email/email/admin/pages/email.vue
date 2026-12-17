<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { EmailLogEntry, EmailSettingsView } from '../../shared/email'
import type { Paginated } from '../../../../../kernel/common'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'settings.update' })

/**
 * The email service (decision 0013): which driver sends the site's email (SMTP or Brevo), the sender,
 * the driver's settings, a test email, and the log of what was sent. Secrets are never shown: a field says
 * whether one is stored; typing replaces it.
 */
const { t, te } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('email.title') })

const { data: view, error: viewError, refresh } = await useFetch<EmailSettingsView>('/api/email/settings')
/** The log: newest first, 50 per page, optionally one status. */
const logPage = ref(1)
const logStatus = ref<'all' | EmailLogEntry['status']>('all')
watch(logStatus, () => {
  logPage.value = 1
})
// The log holds who got what: admins only (`private.read`); a custom role with `settings.read` sees the settings.
const mayReadLog = can('private.read')
const { data: log, error: logError, refresh: refreshLog } = await useFetch<Paginated<EmailLogEntry>>('/api/email/log', {
  immediate: mayReadLog,
  watch: mayReadLog ? undefined : false,
  query: computed(() => ({ perPage: 50, page: logPage.value, ...(logStatus.value !== 'all' ? { status: logStatus.value } : {}) })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 50 })
})

const blank = () => ({ driver: 'smtp' as 'smtp' | 'brevo', fromName: '', fromAddress: '', smtp: { host: '', port: 587, secure: false, username: '' } })
const secrets = reactive<{ smtpPassword: string, brevoApiKey: string }>({ smtpPassword: '', brevoApiKey: '' })
// The draft, and the question before leaving with changes that are not saved (frontend plan step 5): the settings, or
// a secret typed in.
const { state, markSaved } = useSettingsForm(() => view.value?.settings ?? blank(), { alsoUnsaved: () => !!secrets.smtpPassword || !!secrets.brevoApiKey })
const testTo = ref('')
const testing = ref(false)
const readonly = computed(() => !can('settings.update'))

const drivers = computed(() => [
  { label: t('email.drivers.smtp'), value: 'smtp' },
  { label: t('email.drivers.brevo'), value: 'brevo' }
])

/** Brevo's webhook address, shown only in the answer that made it (decision 0013 point 22): kept here until the page is left. */
const shownWebhook = ref<string | null>(null)
/** The settings form: the API's reasons for a field show under it. */
const form = ref<{ setErrors: (errors: ReturnType<typeof apiFormErrors>) => void, getErrors: () => { name?: string }[] } | null>(null)
const { busy: saving, run: save } = useApiAction(async () => {
  // A copy: what is typed while the save runs is not what was sent.
  const sent = JSON.parse(JSON.stringify(state.value)) as typeof state.value
  const saved = await $fetch<EmailSettingsView>('/api/email/settings', {
    method: 'PUT',
    body: { ...sent, ...(secrets.smtpPassword ? { smtpPassword: secrets.smtpPassword } : {}), ...(secrets.brevoApiKey ? { brevoApiKey: secrets.brevoApiKey } : {}) }
  })
  Object.assign(secrets, { smtpPassword: '', brevoApiKey: '' })
  shownWebhook.value = saved.webhook?.address ?? shownWebhook.value
  markSaved(sent)
  await refresh()
  toast.add({ title: t('email.saved'), color: 'success' })
}, { failed: 'email.saveFailed', form, labels: { 'fromName': t('email.fromName'), 'fromAddress': t('email.fromAddress'), 'smtp.host': t('email.smtp.host'), 'smtp.port': t('email.smtp.port'), 'smtp.username': t('email.smtp.username'), 'smtpPassword': t('email.smtp.password'), 'brevoApiKey': t('email.brevoApiKey') } })

const { busy: renewing, run: renewWebhook } = useApiAction(async () => {
  const sure = await confirm({ title: t('email.webhook.renewTitle'), description: t('email.webhook.renewDescription'), confirmLabel: t('email.webhook.renew') })
  if (!sure) return
  const renewed = await $fetch<EmailSettingsView>('/api/email/webhook/renew', { method: 'POST' })
  shownWebhook.value = renewed.webhook?.address ?? null
  await refresh()
}, { failed: 'email.webhook.renewFailed' })

async function sendTest() {
  testing.value = true
  try {
    await $fetch('/api/email/test', { method: 'POST', body: { to: testTo.value } })
    toast.add({ title: t('email.test.sent', { to: testTo.value }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('email.test.failed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    testing.value = false
    await refreshLog()
  }
}

const UBadge = resolveComponent('UBadge')
const RelativeTime = resolveComponent('RelativeTime')
const statusFilter = computed(() => [
  { label: t('email.log.allStatuses'), value: 'all' },
  { label: t('email.log.sent'), value: 'sent' },
  { label: t('email.log.retrying'), value: 'retrying' },
  { label: t('email.log.failed'), value: 'failed' },
  { label: t('email.log.suppressed'), value: 'suppressed' },
  { label: t('email.log.bounced'), value: 'bounced' },
  { label: t('email.log.complained'), value: 'complained' },
  { label: t('email.log.limited'), value: 'limited' }
])
const statusColor = (status: EmailLogEntry['status']) => (status === 'sent' ? 'success' : status === 'retrying' || status === 'suppressed' ? 'warning' : 'error')
/** What sent it, translated where the admin knows the name (modules may add their own). */
/** Core's sources by name; a module's (its name) by its own text `<camelName>.email.source`, else the name itself. */
const moduleSource = (source: string) => `${source.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.email.source`
const sourceLabel = (source: string) => (te(`email.log.sources.${source}`) ? t(`email.log.sources.${source}`) : te(moduleSource(source)) ? t(moduleSource(source)) : source)
const columns = computed<TableColumn<EmailLogEntry>[]>(() => [
  // On a phone the subject and status stay: to whom, when and what sent it go under the subject.
  { accessorKey: 'createdAt', header: t('email.log.when'), cell: ({ row }) => h(RelativeTime, { value: row.original.createdAt }), meta: wideOnly },
  {
    accessorKey: 'subject',
    header: t('email.log.subject'),
    cell: ({ row }) => [row.original.subject, phoneLine([`${row.original.to.join(', ')} · `, h(RelativeTime, { value: row.original.createdAt }), ` · ${sourceLabel(row.original.source)}`], '[overflow-wrap:anywhere]')],
    meta: { class: { td: 'whitespace-normal sm:whitespace-nowrap' } }
  },
  { accessorKey: 'to', header: t('email.log.to'), cell: ({ row }) => row.original.to.join(', '), meta: wideOnly },
  { accessorKey: 'source', header: t('email.log.source'), cell: ({ row }) => sourceLabel(row.original.source), meta: wideOnly },
  {
    accessorKey: 'status',
    header: t('email.log.status'),
    // The reason is shown as text (not only a tooltip).
    cell: ({ row }) => h('div', { class: 'flex flex-col items-start gap-1' }, [
      h(UBadge, { variant: 'subtle', color: statusColor(row.original.status) }, () => t(`email.log.${row.original.status}`)),
      row.original.error ? h('span', { 'class': 'max-w-48 text-xs whitespace-normal text-error [overflow-wrap:anywhere]', 'data-testid': 'email-error' }, row.original.error) : null
    ])
  }
])
</script>

<template>
  <UDashboardPanel id="email">
    <template #header>
      <AdminTopBar :title="t('email.title')">
        <template #right>
          <UBadge
            v-if="view?.configured"
            color="success"
            variant="subtle"
            :label="t('email.ready')"
          />
          <UBadge
            v-else-if="view"
            color="warning"
            variant="subtle"
            :label="view?.secretUnreadable ? t('email.secretUnreadable') : t('email.notSetUp')"
          />
          <UButton
            v-if="!readonly && view"
            :label="t('common.actions.save')"
            :loading="saving"
            @click="save"
          />
        </template>
      </AdminTopBar>
      <EmailTabs />
    </template>

    <template #body>
      <AdminPage :intro="t('email.intro')">
        <!-- A failed load is said so, never shown as "not set up" with a blank form that could be saved over the stored settings. -->
        <ListError v-if="viewError" :error="viewError" @retry="refresh()" />
        <template v-else>
          <UForm
            ref="form"
            :state="state"
            :validate-on="['input', 'change']"
            class="contents"
            @submit.prevent
          >
            <AdminFormGrid>
              <UPageCard :title="t('email.sender')" variant="subtle">
                <fieldset :disabled="readonly" class="flex flex-col gap-4">
                  <UFormField :label="t('email.driver')">
                    <USelect
                      v-model="state.driver"
                      :items="drivers"
                      value-key="value"
                      class="w-full"
                    />
                  </UFormField>
                  <div class="grid gap-4 sm:grid-cols-2">
                    <UFormField :label="t('email.fromName')" name="fromName" required>
                      <UInput v-model="state.fromName" class="w-full" />
                    </UFormField>
                    <UFormField :label="t('email.fromAddress')" name="fromAddress" required>
                      <UInput v-model="state.fromAddress" type="email" class="w-full" />
                    </UFormField>
                  </div>
                </fieldset>
              </UPageCard>

              <UPageCard
                v-if="state.driver === 'smtp'"
                :title="t('email.drivers.smtp')"
                :description="t('email.smtpHelp')"
                variant="subtle"
              >
                <fieldset :disabled="readonly" class="grid gap-4 sm:grid-cols-2">
                  <UFormField :label="t('email.smtp.host')" name="smtp.host" class="sm:col-span-2">
                    <UInput v-model="state.smtp.host" placeholder="smtp.example.org" class="w-full font-mono" />
                  </UFormField>
                  <UFormField :label="t('email.smtp.port')" name="smtp.port">
                    <UInputNumber v-model="state.smtp.port" :min="1" :max="65535" />
                  </UFormField>
                  <UFormField :label="t('email.smtp.secure')" :help="t('email.smtp.secureHelp')">
                    <USwitch v-model="state.smtp.secure" />
                  </UFormField>
                  <UFormField :label="t('email.smtp.username')" name="smtp.username">
                    <UInput v-model="state.smtp.username" autocomplete="off" class="w-full" />
                  </UFormField>
                  <UFormField :label="t('email.smtp.password')" name="smtpPassword" :help="view?.secrets.smtpPassword ? t('email.secretSaved') : undefined">
                    <UInput
                      v-model="secrets.smtpPassword"
                      type="password"
                      autocomplete="new-password"
                      :placeholder="view?.secrets.smtpPassword ? '••••••••' : ''"
                      class="w-full"
                    />
                  </UFormField>
                </fieldset>
              </UPageCard>

              <UPageCard
                v-else
                :title="t('email.drivers.brevo')"
                :description="t('email.brevoHelp')"
                variant="subtle"
              >
                <fieldset :disabled="readonly">
                  <UFormField :label="t('email.brevoApiKey')" name="brevoApiKey" :help="view?.secrets.brevoApiKey ? t('email.secretSaved') : undefined">
                    <UInput
                      v-model="secrets.brevoApiKey"
                      type="password"
                      autocomplete="off"
                      :placeholder="view?.secrets.brevoApiKey ? '••••••••' : ''"
                      class="w-full"
                    />
                  </UFormField>
                </fieldset>
                <!-- Bounces and complaints (decision 0013 point 22): the address to paste into Brevo, shown once. -->
                <section class="mt-4 flex flex-col gap-2 text-sm" data-testid="email-webhook">
                  <h3 class="font-medium text-highlighted">
                    {{ t('email.webhook.title') }}
                  </h3>
                  <template v-if="shownWebhook">
                    <p>{{ t('email.webhook.paste') }}</p>
                    <UInput
                      :model-value="shownWebhook"
                      readonly
                      class="w-full font-mono"
                      :aria-label="t('email.webhook.address')"
                      data-testid="email-webhook-address"
                    />
                    <p class="text-muted">
                      {{ t('email.webhook.once') }}
                    </p>
                  </template>
                  <p v-else-if="view?.webhook?.set" class="text-muted">
                    {{ view.webhook.eventLately ? t('email.webhook.arriving') : t('email.webhook.quiet') }}
                  </p>
                  <p v-else class="text-muted">
                    {{ t('email.webhook.afterSave') }}
                  </p>
                  <UButton
                    v-if="!readonly && view?.webhook?.set"
                    :label="t('email.webhook.renew')"
                    color="neutral"
                    variant="outline"
                    size="sm"
                    class="self-start"
                    :loading="renewing"
                    @click="renewWebhook"
                  />
                </section>
              </UPageCard>

              <UPageCard
                v-if="!readonly"
                :title="t('email.test.title')"
                :description="t('email.test.help')"
                variant="subtle"
              >
                <div class="flex gap-2">
                  <UInput
                    v-model="testTo"
                    type="email"
                    :placeholder="t('email.test.placeholder')"
                    class="flex-1"
                    :aria-label="t('email.test.to')"
                  />
                  <UButton
                    :label="t('email.test.send')"
                    color="neutral"
                    variant="outline"
                    :loading="testing"
                    :disabled="!view?.configured || !testTo"
                    @click="sendTest"
                  />
                </div>
              </UPageCard>
            </AdminFormGrid>
          </UForm>

          <EmailSuppressions v-if="!readonly" />

          <section class="flex flex-col gap-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="font-semibold text-highlighted">
                {{ t('email.log.title') }}
              </h2>
              <USelect
                v-model="logStatus"
                :items="statusFilter"
                value-key="value"
                class="w-44"
                :aria-label="t('email.log.status')"
              />
            </div>
            <ListEmpty v-if="!mayReadLog" icon="i-lucide-lock" :description="t('common.list.noAccess')" />
            <ListError v-else-if="logError" :error="logError" @retry="refreshLog()" />
            <template v-else>
              <!-- Focusable, so the log scrolls by keyboard too. -->
              <UTable
                :data="log.items"
                :columns="columns"
                tabindex="0"
                :aria-label="t('email.log.title')"
              >
                <template #empty>
                  <ListEmpty icon="i-lucide-mail" :title="t('email.log.empty')" />
                </template>
              </UTable>
              <ListPager v-model:page="logPage" :total="log.total" :per-page="log.perPage" />
            </template>
          </section>
        </template>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
