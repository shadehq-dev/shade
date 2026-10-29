<script setup lang="ts">
import type { AiChange } from '../../../publishing/shared/ai-changes'
import { diffEntryData, type FieldChange } from '../../../entries/shared'
import type { ReviewQueue, ReviewRequest } from '../../shared/reviews'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'content.read' })

/**
 * What waits for review (decision 0012), for those who may publish it: review requests from writers, and the AI's
 * changes nobody reviewed yet, in the same comparison (field by field, block by block). A request is approved
 * (its version is published, by the reviewer) or sent back with a comment; an AI change is published or reverted.
 */
const { t, locale } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const { load: loadDefinitions } = useBlockDefinitions()
const { bySlug } = useCollections()
useSeoMeta({ title: () => t('publishing.reviews.title') })

const { data: queue, error, refresh } = await useFetch<ReviewQueue>('/api/reviews', { default: () => ({ requests: [], aiChanges: [] }) })

const editorOf = useEditorUrl()
const apiOf = (collection: string, id: string) => `/api/collections/${collection}/${id}`
const kindOf = (collection: string) => bySlug.get(collection)?.labels.singular ?? collection

// ── The comparison ──────────────────────────────────────────────────────────────────────────────────────────
const diffOpen = ref(false)
const diffTitle = ref('')
const diff = ref<FieldChange[] | null>(null)

async function compare(collection: string, id: string, title: string, before: string | null, after: string) {
  diffTitle.value = title
  diff.value = null
  diffOpen.value = true
  await loadDefinitions().catch(() => null)
  const version = (versionId: string) => $fetch<{ data: Record<string, unknown> }>(`${apiOf(collection, id)}/versions/${versionId}`)
  const [next, previous] = await Promise.all([version(after), before ? version(before) : null])
  diff.value = diffEntryData(bySlug.get(collection)?.fields ?? [], previous?.data ?? {}, next.data, locale.value)
}

// ── Review requests ─────────────────────────────────────────────────────────────────────────────────────────
const deciding = ref<{ request: ReviewRequest, action: 'approve' | 'send-back' } | null>(null)
const comment = ref('')
const busy = ref(false)

function decide(request: ReviewRequest, action: 'approve' | 'send-back') {
  deciding.value = { request, action }
  comment.value = ''
}

async function submitDecision() {
  if (!deciding.value) return
  const { request, action } = deciding.value
  busy.value = true
  try {
    await $fetch(`/api/reviews/${request.id}/${action}`, { method: 'POST', body: comment.value.trim() ? { comment: comment.value.trim() } : {} })
    toast.add({ title: action === 'approve' ? t('publishing.reviews.approved', { title: request.title }) : t('publishing.reviews.sentBack', { title: request.title }), color: 'success' })
    deciding.value = null
    await refresh()
  } catch (error) {
    toast.add({ title: t('publishing.reviews.decideFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}

// ── AI changes ──────────────────────────────────────────────────────────────────────────────────────────────
async function publishAiChange(change: AiChange) {
  try {
    await $fetch(`${apiOf(change.collection, change.entryId)}/publish`, { method: 'POST', body: { versionId: change.versionId, note: 'Reviewed AI change' } })
    toast.add({ title: t('publishing.reviews.approved', { title: change.title }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('publishing.reviews.decideFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function revertAiChange(change: AiChange) {
  const ok = await confirm({ title: t('ai.changes.revert.title', { title: change.title }), description: t('ai.changes.revert.description'), confirmLabel: t('ai.changes.actions.revert'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/ai-changes/${change.versionId}/revert`, { method: 'POST', query: { collection: change.collection } })
    await refresh()
  } catch (error) {
    toast.add({ title: t('ai.changes.revert.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <UDashboardPanel id="reviews">
    <template #header>
      <UDashboardNavbar :title="t('publishing.reviews.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <ListEmpty v-else-if="!queue.requests.length && !queue.aiChanges.length" icon="i-lucide-list-checks" :title="t('publishing.reviews.empty')" />

        <section v-if="queue.requests.length" class="flex flex-col gap-3" data-testid="review-requests">
          <h2 class="font-semibold text-highlighted">
            {{ t('publishing.reviews.requests') }}
          </h2>
          <UCard v-for="request in queue.requests" :key="request.id" :data-testid="`review-${request.entryId}`">
            <div class="flex flex-col gap-2 text-sm">
              <div class="flex flex-wrap items-center gap-2">
                <NuxtLink :to="editorOf(request.collection, request.entryId)" class="font-medium text-highlighted hover:underline">
                  {{ request.title || '—' }}
                </NuxtLink>
                <span class="text-xs text-muted">{{ kindOf(request.collection) }}</span>
                <UBadge
                  v-if="request.changedSince"
                  color="warning"
                  variant="subtle"
                  size="sm"
                  :label="t('publishing.reviews.changedSince')"
                />
              </div>
              <p class="text-muted">
                {{ t('publishing.reviews.by', { name: request.submittedBy?.name ?? '—', when: timeAgo(request.createdAt) }) }}
              </p>
              <p v-if="request.note" class="italic">
                “{{ request.note }}”
              </p>
              <div class="flex flex-wrap gap-2">
                <UButton
                  color="neutral"
                  variant="outline"
                  size="sm"
                  icon="i-lucide-git-compare"
                  :label="t('publishing.reviews.compare')"
                  @click="compare(request.collection, request.entryId, request.title, request.publishedVersionId, request.versionId)"
                />
                <UButton
                  size="sm"
                  icon="i-lucide-check"
                  :label="t('publishing.reviews.approve')"
                  @click="decide(request, 'approve')"
                />
                <UButton
                  color="warning"
                  variant="soft"
                  size="sm"
                  icon="i-lucide-undo-2"
                  :label="t('publishing.reviews.sendBack')"
                  @click="decide(request, 'send-back')"
                />
              </div>
            </div>
          </UCard>
        </section>

        <section v-if="queue.aiChanges.length" class="flex flex-col gap-3" data-testid="review-ai-changes">
          <h2 class="font-semibold text-highlighted">
            {{ t('publishing.reviews.aiChanges') }}
          </h2>
          <UCard v-for="change in queue.aiChanges" :key="change.versionId">
            <div class="flex flex-col gap-2 text-sm">
              <div class="flex flex-wrap items-center gap-2">
                <NuxtLink :to="editorOf(change.collection, change.entryId)" class="font-medium text-highlighted hover:underline">
                  {{ change.title || '—' }}
                </NuxtLink>
                <span class="text-xs text-muted">{{ kindOf(change.collection) }}</span>
              </div>
              <p class="text-muted">
                {{ t('publishing.reviews.by', { name: change.authorName ?? '—', when: timeAgo(change.createdAt) }) }}
              </p>
              <div class="flex flex-wrap gap-2">
                <UButton
                  color="neutral"
                  variant="outline"
                  size="sm"
                  icon="i-lucide-git-compare"
                  :label="t('publishing.reviews.compare')"
                  @click="compare(change.collection, change.entryId, change.title, change.previousVersionId, change.versionId)"
                />
                <UButton
                  size="sm"
                  icon="i-lucide-upload"
                  :label="t('publishing.reviews.publish')"
                  @click="publishAiChange(change)"
                />
                <UButton
                  color="error"
                  variant="soft"
                  size="sm"
                  icon="i-lucide-undo-2"
                  :label="t('ai.changes.actions.revert')"
                  :disabled="!change.previousVersionId"
                  @click="revertAiChange(change)"
                />
              </div>
            </div>
          </UCard>
        </section>
      </div>

      <USlideover v-model:open="diffOpen" :title="t('publishing.reviews.compareTitle', { title: diffTitle })" :ui="{ content: 'max-w-2xl' }">
        <template #body>
          <ListLoading v-if="diff === null" />
          <p v-else-if="!diff.length" class="text-sm">
            {{ t('ai.changes.diff.none') }}
          </p>
          <FieldChangeList v-else :changes="diff" data-testid="review-diff" />
        </template>
      </USlideover>

      <UModal
        :open="!!deciding"
        :title="deciding?.action === 'approve' ? t('publishing.reviews.approveTitle', { title: deciding.request.title }) : t('publishing.reviews.sendBackTitle', { title: deciding?.request.title ?? '' })"
        @update:open="(value: boolean) => { if (!value) deciding = null }"
      >
        <template #body>
          <div class="flex flex-col gap-3 text-sm">
            <p class="text-muted">
              {{ deciding?.action === 'approve' ? t('publishing.reviews.approveHelp') : t('publishing.reviews.sendBackHelp') }}
            </p>
            <UFormField :label="t('publishing.reviews.comment')" name="comment" :required="deciding?.action === 'send-back'">
              <UTextarea v-model="comment" :rows="3" class="w-full" />
            </UFormField>
          </div>
        </template>
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :label="t('common.actions.cancel')"
              @click="deciding = null"
            />
            <UButton
              :color="deciding?.action === 'approve' ? 'primary' : 'warning'"
              :label="deciding?.action === 'approve' ? t('publishing.reviews.approve') : t('publishing.reviews.sendBack')"
              :loading="busy"
              :disabled="deciding?.action === 'send-back' && !comment.trim()"
              @click="submitDecision"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
