<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { EmailLogEntry, EmailSettingsView } from '../../shared/email'
import type { Paginated } from '../../../../platform/common'

/**
 * The email service (decisions 0012, 0020): which driver sends the site's email (SMTP or Brevo), the sender,
 * the driver's settings, a test email, and the log of what was sent. Secrets are never shown: a field says
 * whether one is stored; typing replaces it.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
useSeoMeta({ title: () => t('email.title') })

const { data: view, refresh } = await useFetch<EmailSettingsView>('/api/email/settings')
const { data: log, refresh: refreshLog } = await useFetch<Paginated<EmailLogEntry>>('/api/email/log', {
  query: { perPage: 20 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

const blank = () => ({ driver: 'smtp' as 'smtp' | 'brevo', fromName: '', fromAddress: '', smtp: { host: '', port: 587, secure: false, username: '' } })
const state = reactive(structuredClone(toRaw(view.value?.settings) ?? blank()))
const secrets = reactive<{ smtpPassword: string, brevoApiKey: string }>({ smtpPassword: '', brevoApiKey: '' })
const saving = ref(false)
const testTo = ref('')
const testing = ref(false)
const readonly = computed(() => !can('settings.update'))

const drivers = computed(() => [
  { label: t('email.drivers.smtp'), value: 'smtp' },
  { label: t('email.drivers.brevo'), value: 'brevo' }
])

async function save() {
  saving.value = true
  try {
    await $fetch('/api/email/settings', {
      method: 'PUT',
      body: { ...toRaw(state), ...(secrets.smtpPassword ? { smtpPassword: secrets.smtpPassword } : {}), ...(secrets.brevoApiKey ? { brevoApiKey: secrets.brevoApiKey } : {}) }
    })
    Object.assign(secrets, { smtpPassword: '', brevoApiKey: '' })
    await refresh()
    toast.add({ title: t('email.saved'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('email.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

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
const columns = computed<TableColumn<EmailLogEntry>[]>(() => [
  { accessorKey: 'createdAt', header: t('email.log.when'), cell: ({ row }) => timeAgo(row.original.createdAt) },
  { accessorKey: 'subject', header: t('email.log.subject') },
  { accessorKey: 'to', header: t('email.log.to'), cell: ({ row }) => row.original.to.join(', ') },
  { accessorKey: 'source', header: t('email.log.source') },
  {
    accessorKey: 'status',
    header: t('email.log.status'),
    cell: ({ row }) => h(UBadge, { variant: 'subtle', color: row.original.status === 'sent' ? 'success' : row.original.status === 'retrying' ? 'warning' : 'error', title: row.original.error ?? undefined }, () => t(`email.log.${row.original.status}`))
  }
])
</script>

<template>
  <UDashboardPanel id="email">
    <template #header>
      <UDashboardNavbar :title="t('email.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UBadge
            v-if="view?.configured"
            color="success"
            variant="subtle"
            :label="t('email.ready')"
          />
          <UBadge
            v-else
            color="warning"
            variant="subtle"
            :label="t('email.notSetUp')"
          />
          <UButton
            v-if="!readonly"
            :label="t('common.actions.save')"
            :loading="saving"
            @click="save"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <p class="text-sm text-muted">
          {{ t('email.intro') }}
        </p>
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
              <UFormField :label="t('email.fromName')" required>
                <UInput v-model="state.fromName" class="w-full" />
              </UFormField>
              <UFormField :label="t('email.fromAddress')" required>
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
            <UFormField :label="t('email.smtp.host')" class="sm:col-span-2">
              <UInput v-model="state.smtp.host" placeholder="smtp.example.org" class="w-full font-mono" />
            </UFormField>
            <UFormField :label="t('email.smtp.port')">
              <UInputNumber v-model="state.smtp.port" :min="1" :max="65535" />
            </UFormField>
            <UFormField :label="t('email.smtp.secure')" :help="t('email.smtp.secureHelp')">
              <USwitch v-model="state.smtp.secure" />
            </UFormField>
            <UFormField :label="t('email.smtp.username')">
              <UInput v-model="state.smtp.username" autocomplete="off" class="w-full" />
            </UFormField>
            <UFormField :label="t('email.smtp.password')" :help="view?.secrets.smtpPassword ? t('email.secretSaved') : undefined">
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
            <UFormField :label="t('email.brevoApiKey')" :help="view?.secrets.brevoApiKey ? t('email.secretSaved') : undefined">
              <UInput
                v-model="secrets.brevoApiKey"
                type="password"
                autocomplete="off"
                :placeholder="view?.secrets.brevoApiKey ? '••••••••' : ''"
                class="w-full"
              />
            </UFormField>
          </fieldset>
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

        <section class="flex flex-col gap-2">
          <h2 class="font-semibold text-highlighted">
            {{ t('email.log.title') }}
          </h2>
          <!-- Focusable, so the log scrolls by keyboard too. -->
          <UTable
            :data="log.items"
            :columns="columns"
            :empty="t('email.log.empty')"
            tabindex="0"
            :aria-label="t('email.log.title')"
          />
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
