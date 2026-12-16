<script setup lang="ts">
import type { RecordRow } from '../../../../../content/entries/shared/index.ts'

definePageMeta({ can: 'private.read' })

/**
 * One contact of the People screen (decision 0002 point 24): its address, whether the person confirmed it, the language
 * last used and whether it belongs to an account; then what each module keeps about them, in a panel per module
 * (`admin.contactPanels`), each shown only to whom may perform its `requires` and in its own error boundary. A panel
 * reads its module's data through the module's own routes, with the team member's rights. The contact is the contacts
 * record entity's generated get (RS5i): its fields in `data`.
 */
const { t, te } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id))
const { data: contact, error } = await useFetch<RecordRow>(() => `/api/contacts/${id.value}`)
useSeoMeta({ title: () => (contact.value?.data.email as string | undefined) ?? t('contacts.title') })

const { contactPanels } = useModuleParts()
// Read-only all the way down: a panel that writes to it changes nothing.
const shown = computed(() => contact.value
  ? readonly({ id: contact.value.id, email: contact.value.data.email, confirmedAt: contact.value.data.confirmedAt, language: contact.value.data.language, accountId: contact.value.data.account })
  : null)
const confirmedAt = computed(() => (contact.value?.data.confirmedAt as string | null | undefined) ?? null)
const language = computed(() => (contact.value?.data.language as string | null | undefined) ?? null)
const accountId = computed(() => (contact.value?.data.account as string | null | undefined) ?? null)
</script>

<template>
  <UDashboardPanel id="person">
    <template #header>
      <AdminTopBar :title="(contact?.data.email as string) ?? t('contacts.title')" />
    </template>

    <template #body>
      <AdminPage>
        <ListError v-if="error" :error="error" />
        <template v-else-if="contact && shown">
          <UPageCard :title="t('contacts.person')" variant="subtle" data-testid="contact-details">
            <dl class="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              <dt class="text-muted">
                {{ t('contacts.columns.email') }}
              </dt>
              <dd class="[overflow-wrap:anywhere]">
                {{ contact.data.email }}
              </dd>
              <dt class="text-muted">
                {{ t('contacts.columns.status') }}
              </dt>
              <dd>
                <template v-if="confirmedAt">
                  {{ t('contacts.confirmed') }} (<RelativeTime :value="confirmedAt" />)
                </template>
                <template v-else>
                  {{ t('contacts.unconfirmed') }}
                </template>
              </dd>
              <dt class="text-muted">
                {{ t('contacts.columns.language') }}
              </dt>
              <dd>{{ language ?? t('contacts.noLanguage') }}</dd>
              <dt class="text-muted">
                {{ t('contacts.columns.account') }}
              </dt>
              <dd>{{ accountId ? t('contacts.hasAccount') : t('contacts.noAccount') }}</dd>
            </dl>
          </UPageCard>
          <UPageCard
            v-for="panel in contactPanels"
            :key="`${panel.plugin}/${panel.id}`"
            :title="te(panel.label) ? t(panel.label) : panel.label"
            variant="subtle"
            :data-testid="`contact-panel-${panel.plugin}-${panel.id}`"
          >
            <ModulePart :part="panel" :attrs="{ contact: shown }" />
          </UPageCard>
          <p v-if="!contactPanels.length" class="text-sm text-muted">
            {{ t('contacts.noPanels') }}
          </p>
        </template>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
