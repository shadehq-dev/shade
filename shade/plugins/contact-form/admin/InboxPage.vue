<script setup lang="ts">
/**
 * Admin inbox for contact form submissions, mounted at /plugins/contact-form/inbox.
 * - The list on the left (newest first, search, unread only), the selected message on the right.
 * - Opening a message marks it read; it can be marked unread again. Reply opens the mail program, addressed to
 *   the sender.
 */
import type { Paginated } from '../../../platform/common'
import type { ContactSubmission } from '../shared/schema'

const { t } = useI18n()
const can = useCan()
const toast = useToast()

const unreadOnly = ref(false)
const search = ref('')
const page = ref(1)
watch([unreadOnly, search], () => {
  page.value = 1
})

const { data, refresh } = await useFetch<Paginated<ContactSubmission>>('/api/plugins/contact-form/submissions', {
  query: { unreadOnly, search, page, perPage: 30 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 30 })
})
const selectedId = ref<string | null>(null)
const selected = computed(() => data.value.items.find(item => item.id === selectedId.value) ?? null)

async function setRead(submission: ContactSubmission, read: boolean) {
  if (!can('contact-form.submissions.manage') || submission.read === read) return
  try {
    await $fetch(`/api/plugins/contact-form/submissions/${submission.id}`, { method: 'PATCH', body: { read } })
    await refresh()
  } catch (error) {
    toast.add({ title: t('contactForm.inbox.updateFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function open(submission: ContactSubmission) {
  selectedId.value = submission.id
  await setRead(submission, true)
}

const replyHref = (submission: ContactSubmission) => `mailto:${encodeURIComponent(submission.email)}?subject=${encodeURIComponent(t('contactForm.inbox.replySubject'))}`
</script>

<template>
  <UDashboardPanel id="contact-form-inbox" :default-size="30" resizable>
    <template #header>
      <UDashboardNavbar :title="t('contactForm.inbox.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('contactForm.inbox.search')"
            class="w-full"
          />
        </template>
        <template #right>
          <USwitch v-model="unreadOnly" :label="t('contactForm.inbox.unreadOnly')" />
        </template>
      </UDashboardToolbar>
    </template>
    <template #body>
      <ul class="flex flex-col gap-1" :aria-label="t('contactForm.inbox.title')">
        <li v-for="submission in data.items" :key="submission.id">
          <button
            type="button"
            class="flex w-full flex-col gap-0.5 rounded-md p-2 text-left hover:bg-elevated"
            :class="{ 'bg-elevated': submission.id === selectedId }"
            :aria-current="submission.id === selectedId ? 'true' : undefined"
            @click="open(submission)"
          >
            <span class="flex items-center gap-2">
              <span v-if="!submission.read" class="size-2 shrink-0 rounded-full bg-primary" :aria-label="t('contactForm.inbox.unread')" />
              <span class="flex-1 truncate" :class="submission.read ? 'text-muted' : 'font-semibold text-highlighted'">{{ submission.name }}</span>
              <span class="shrink-0 text-xs text-dimmed">{{ timeAgo(submission.createdAt) }}</span>
            </span>
            <span class="truncate text-sm text-muted">{{ submission.message }}</span>
          </button>
        </li>
      </ul>
      <UEmpty v-if="!data.items.length" icon="i-lucide-inbox" :description="t('contactForm.inbox.empty')" />
      <UPagination
        v-if="data.total > data.perPage"
        v-model:page="page"
        :items-per-page="data.perPage"
        :total="data.total"
      />
    </template>
  </UDashboardPanel>

  <UDashboardPanel id="contact-form-message">
    <template #header>
      <UDashboardNavbar v-if="selected" :title="selected.name">
        <template #right>
          <UButton
            v-if="can('contact-form.submissions.manage')"
            color="neutral"
            variant="ghost"
            icon="i-lucide-mail-question"
            :label="t('contactForm.inbox.markUnread')"
            @click="setRead(selected, false)"
          />
          <UButton
            icon="i-lucide-reply"
            :label="t('contactForm.inbox.reply')"
            :to="replyHref(selected)"
            external
          />
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <article v-if="selected" class="flex flex-col gap-4" data-testid="contact-message">
        <div class="text-sm">
          <a :href="`mailto:${selected.email}`" class="text-primary">{{ selected.email }}</a>
          <span class="text-muted"> · {{ new Date(selected.createdAt).toLocaleString() }}</span>
        </div>
        <p class="whitespace-pre-wrap">
          {{ selected.message }}
        </p>
        <p v-if="selected.consent" class="text-sm text-muted">
          {{ t('contactForm.inbox.consent', { text: selected.consent.text, date: new Date(selected.consent.at).toLocaleString() }) }}
        </p>
      </article>
      <UEmpty v-else icon="i-lucide-mail" :description="t('contactForm.inbox.selectMessage')" />
    </template>
  </UDashboardPanel>
</template>
