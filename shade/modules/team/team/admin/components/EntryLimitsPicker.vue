<script setup lang="ts">
import type { EntryLimit } from '../../../../../kernel/permissions.ts'
import type { EntryLimits } from '../../../../../features/entries/shared/index.ts'

/**
 * A custom role's entry limits (decision 0010 point 19): per collection, whether its members edit, delete and publish
 * every entry (All entries, never kept), the entries of their groups and their own, or only their own. Viewing and
 * creating stay as the collection's actions say.
 */
const props = defineProps<{
  /** The collections whose entries the role may edit, delete or publish (no singletons). */
  collections: readonly { slug: string, labels: { plural: string } }[]
}>()
const limits = defineModel<EntryLimits>({ required: true })

const { t } = useI18n()

type Choice = EntryLimit | 'all'
const options = computed(() => (['all', 'group', 'own'] as const).map(value => ({ value, label: t(`team.customRoles.limit.${value}`) })))
const choiceOf = (collection: string): Choice => limits.value[collection] ?? 'all'
const isChoice = (value: unknown): value is Choice => value === 'all' || value === 'group' || value === 'own'

function set(collection: string, choice: Choice) {
  const others = Object.fromEntries(Object.entries(limits.value).filter(([slug]) => slug !== collection))
  limits.value = choice === 'all' ? others : { ...others, [collection]: choice }
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <URadioGroup
      v-for="collection in props.collections"
      :key="collection.slug"
      :legend="t('team.customRoles.entriesOf', { collection: collection.labels.plural })"
      orientation="horizontal"
      size="sm"
      :items="options"
      :model-value="choiceOf(collection.slug)"
      :data-testid="`role-entries-${collection.slug}`"
      @update:model-value="isChoice($event) && set(collection.slug, $event)"
    />
  </div>
</template>
