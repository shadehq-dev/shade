<script setup lang="ts">
import type { EditedEntry } from '@shadestack/core/schema'

/**
 * Core's module "Edited lately" (decision 0009 point 22.1): the ten entries changed last, everyone's, that this team member
 * may open (the server leaves out the rest, and what is in the trash), each linked to its editor with its collection, who
 * changed it and when.
 */
const { t } = useI18n()
const { bySlug } = useCollections()
const editorUrl = useEditorUrl()
const { data, error } = await useFetch<EditedEntry[]>('/api/dashboard/edited-lately', { key: 'dashboard:edited-lately', default: () => [] })
/** A singleton is named by its collection; another entry without a title says so. */
function titleOf(entry: EditedEntry): string {
  if (entry.title) return entry.title
  const collection = bySlug.get(entry.collection)
  return collection?.singleton ? collection.labels.singular : t('common.untitled')
}
</script>

<template>
  <div class="flex flex-col gap-3" data-testid="dashboard-edited-lately">
    <p v-if="error" class="text-sm text-muted">
      {{ t('app.dashboard.modules.editedLately.failed') }}
    </p>
    <p v-else-if="!data.length" class="text-sm text-muted">
      {{ t('app.dashboard.modules.editedLately.none') }}
    </p>
    <ul v-else class="flex flex-col gap-1">
      <li v-for="entry in data" :key="`${entry.collection}:${entry.id}`" class="flex flex-wrap items-baseline gap-x-2">
        <ULink :to="editorUrl(entry.collection, entry.id)" class="font-medium text-highlighted hover:underline">
          {{ titleOf(entry) }}
        </ULink>
        <span class="text-sm text-muted">
          {{ bySlug.get(entry.collection)?.labels.singular ?? entry.collection }} ·
          {{ entry.updatedBy?.name ?? t('app.dashboard.modules.editedLately.someone') }} ·
          <RelativeTime :value="entry.updatedAt" />
        </span>
      </li>
    </ul>
  </div>
</template>
