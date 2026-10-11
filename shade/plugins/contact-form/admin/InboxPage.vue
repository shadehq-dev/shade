<script setup lang="ts">
/**
 * Admin inbox for contact form submissions. Mounted at /plugins/contact-form/inbox by the CMS Nuxt
 * module; Nuxt UI components and CMS composables (useCan) are auto-imported like in apps/admin.
 * TODO(07-modules):
 * - Fetch GET /api/plugins/contact-form/submissions (search, unread filter, pagination).
 * - List on the left (name, excerpt, time, unread dot), selected message on the right (UDashboardPanel pair).
 * - Opening a message marks it read (PATCH …/submissions/:id { read: true }); "Mark unread" action.
 * - "Reply" = mailto: link with the submitter's email.
 */
import type { ContactSubmission } from '../shared/schema'

const { t } = useI18n()
const submissions = ref<ContactSubmission[]>([])
const selected = ref<ContactSubmission | null>(null)
const unreadOnly = ref(false)
</script>

<template>
  <UDashboardPanel id="contact-form-inbox" :default-size="30" resizable>
    <template #header>
      <UDashboardNavbar :title="t('contactForm.inbox.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <USwitch v-model="unreadOnly" :label="t('contactForm.inbox.unreadOnly')" />
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <button
        v-for="submission in submissions"
        :key="submission.id"
        type="button"
        class="flex w-full flex-col gap-0.5 rounded-md p-2 text-left hover:bg-elevated"
        @click="selected = submission"
      >
        <span class="font-medium" :class="{ 'text-highlighted': !submission.read }">{{ submission.name }}</span>
        <span class="truncate text-sm text-muted">{{ submission.message }}</span>
      </button>
      <UEmpty v-if="!submissions.length" icon="i-lucide-inbox" :description="t('contactForm.inbox.empty')" />
    </template>
  </UDashboardPanel>

  <UDashboardPanel id="contact-form-message">
    <template #body>
      <div v-if="selected" class="flex flex-col gap-4">
        <div>
          <p class="font-medium">
            {{ selected.name }}
          </p>
          <a :href="`mailto:${selected.email}`" class="text-sm text-primary">{{ selected.email }}</a>
        </div>
        <p class="whitespace-pre-wrap">
          {{ selected.message }}
        </p>
      </div>
      <UEmpty v-else icon="i-lucide-mail" :description="t('contactForm.inbox.selectMessage')" />
    </template>
  </UDashboardPanel>
</template>
