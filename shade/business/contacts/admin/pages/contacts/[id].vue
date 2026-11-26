<script setup lang="ts">
import type { Contact } from '../../../shared/contacts'

definePageMeta({ can: 'private.read' })

/**
 * One contact of the People screen (decision 0002 point 24): its address, whether the person confirmed it, the language
 * last used and whether it belongs to an account; then what each plugin keeps about them, in a panel per plugin
 * (`admin.contactPanels`), each shown only to whom may perform its `requires` and in its own error boundary. A panel
 * reads its plugin's data through the plugin's own routes, with the team member's rights.
 */
const { t, te } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id))
const { data: contact, error } = await useFetch<Contact>(() => `/api/contacts/${id.value}`)
useSeoMeta({ title: () => contact.value?.email ?? t('contacts.title') })

const { contactPanels } = usePluginParts()
// Read-only all the way down: a panel that writes to it changes nothing.
const shown = computed(() => contact.value
  ? readonly({ id: contact.value.id, email: contact.value.email, confirmedAt: contact.value.confirmedAt, language: contact.value.language, accountId: contact.value.accountId })
  : null)
</script>

<template>
  <UDashboardPanel id="person">
    <template #header>
      <UDashboardNavbar :title="contact?.email ?? t('contacts.title')">
        <template #leading>
          <UButton
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            to="/contacts"
            :aria-label="t('contacts.back')"
          />
        </template>
      </UDashboardNavbar>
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
                {{ contact.email }}
              </dd>
              <dt class="text-muted">
                {{ t('contacts.columns.status') }}
              </dt>
              <dd>
                <template v-if="contact.confirmedAt">
                  {{ t('contacts.confirmed') }} (<RelativeTime :value="contact.confirmedAt" />)
                </template>
                <template v-else>
                  {{ t('contacts.unconfirmed') }}
                </template>
              </dd>
              <dt class="text-muted">
                {{ t('contacts.columns.language') }}
              </dt>
              <dd>{{ contact.language ?? t('contacts.noLanguage') }}</dd>
              <dt class="text-muted">
                {{ t('contacts.columns.account') }}
              </dt>
              <dd>{{ contact.accountId ? t('contacts.hasAccount') : t('contacts.noAccount') }}</dd>
            </dl>
          </UPageCard>
          <UPageCard
            v-for="panel in contactPanels"
            :key="`${panel.plugin}/${panel.id}`"
            :title="te(panel.label) ? t(panel.label) : panel.label"
            variant="subtle"
            :data-testid="`contact-panel-${panel.plugin}-${panel.id}`"
          >
            <PluginPart :part="panel" :attrs="{ contact: shown }" />
          </UPageCard>
          <p v-if="!contactPanels.length" class="text-sm text-muted">
            {{ t('contacts.noPanels') }}
          </p>
        </template>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
