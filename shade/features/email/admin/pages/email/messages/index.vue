<script setup lang="ts">
import { EMAIL_TEMPLATE_GROUPS, type EmailTemplateView } from '../../../../shared/templates'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'settings.update' })

/**
 * The wording of core's emails (decision 0010 point 30): every email SHADE sends with editable text, grouped, and which
 * languages an admin edited. Opening one edits it.
 */
const { t, locale } = useI18n()
// A language's name in the admin's language (`Intl.DisplayNames`).
const { nameOf } = useLanguages()
useSeoMeta({ title: () => t('email.messages.title') })

const { data, error, refresh } = await useFetch<{ items: EmailTemplateView[] }>('/api/email/templates', { default: () => ({ items: [] }) })
const groups = computed(() => EMAIL_TEMPLATE_GROUPS.map(group => ({ group, items: data.value.items.filter(item => item.group === group) })).filter(entry => entry.items.length))
// A plugin's email is named by the plugin (decision 0010 point 32), in the admin's language or else English; core's by this screen's texts.
const words = (item: EmailTemplateView, field: 'title' | 'description') => (item.plugin ? item.plugin[field][locale.value] ?? item.plugin[field].en ?? item.id : t(`email.messages.templates.${item.id}.${field}`))
const editedIn = (item: EmailTemplateView) => item.order.filter(language => item.languages[language]?.edited)
</script>

<template>
  <UDashboardPanel id="email-messages">
    <template #header>
      <UDashboardNavbar :title="t('email.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
      <EmailTabs />
    </template>

    <template #body>
      <AdminPage width="narrow" :intro="t('email.messages.intro')">
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <template v-else>
          <section
            v-for="{ group, items } in groups"
            :key="group"
            class="flex flex-col gap-2"
            :data-testid="`email-messages-${group}`"
          >
            <h2 class="font-semibold text-highlighted">
              {{ t(`email.messages.groups.${group}`) }}
            </h2>
            <ul class="divide-y divide-default rounded-xl border border-default">
              <li v-for="item in items" :key="item.id">
                <NuxtLink :to="`/email/messages/${item.id}`" class="flex flex-wrap items-center justify-between gap-2 p-3 hover:bg-elevated/50 focus-visible:outline-2 focus-visible:outline-primary">
                  <span class="flex min-w-0 flex-col">
                    <span class="font-medium text-highlighted">{{ words(item, 'title') }}</span>
                    <span class="text-sm text-muted">{{ words(item, 'description') }}</span>
                  </span>
                  <span class="flex gap-1">
                    <UBadge
                      v-for="language in editedIn(item)"
                      :key="language"
                      color="primary"
                      variant="subtle"
                      :label="t('email.messages.editedIn', { language: nameOf(language) })"
                    />
                  </span>
                </NuxtLink>
              </li>
            </ul>
          </section>
        </template>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
