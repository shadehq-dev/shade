<script setup lang="ts">
import { canContain, type BlockCategory, type SerializedBlockDefinition } from '..'

/**
 * Modal listing insertable block types, grouped by category, with search: the blocks field's picker (it came with
 * the old visual editor, which went with decision 0013).
 * - Only types the nesting rules allow at the insertion point (`canContain`, the server's rules), so internal
 *   types like `column` never show at the top level.
 * - Search matches label, type and description (label matches first); Enter picks the first match.
 */
const props = defineProps<{
  definitions: Map<string, SerializedBlockDefinition>
  /** Type of the container being inserted into; `null` for the top level. */
  parentType: string | null
  /** Types above the insertion point, outermost first (for rules like "no columns in columns"). */
  ancestors?: readonly string[]
  /** Only these types (a blocks field's `allowed`); default every type the nesting rules allow. */
  only?: readonly string[]
}>()

const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  pick: [type: string]
}>()

const { t } = useI18n()

const categoryLabels = computed<Record<BlockCategory, string>>(() => ({
  hero: t('entries.blocks.picker.categories.hero'),
  content: t('entries.blocks.picker.categories.content'),
  marketing: t('entries.blocks.picker.categories.marketing'),
  media: t('entries.blocks.picker.categories.media'),
  layout: t('entries.blocks.picker.categories.layout'),
  form: t('entries.blocks.picker.categories.form')
}))

const search = ref('')

watch(open, (value) => {
  if (value) search.value = ''
})

const allowed = computed(() => [...props.definitions.values()].filter(definition =>
  canContain(props.parentType, definition.type, props.ancestors ?? []) && (!props.only || props.only.includes(definition.type))))
const matches = computed(() => {
  const query = search.value.trim().toLowerCase()
  if (!query) return allowed.value
  // Label matches first (starting with the query before containing it), then type and description matches.
  const rank = (definition: SerializedBlockDefinition) => {
    const label = definition.label.toLowerCase()
    if (label.startsWith(query)) return 0
    if (label.includes(query)) return 1
    if (definition.type.includes(query)) return 2
    return (definition.description ?? '').toLowerCase().includes(query) ? 3 : 4
  }
  return allowed.value.map(definition => ({ definition, rank: rank(definition) }))
    .filter(entry => entry.rank < 4)
    .sort((a, b) => a.rank - b.rank)
    .map(entry => entry.definition)
})

const groups = computed(() => {
  const byCategory = new Map<BlockCategory, SerializedBlockDefinition[]>()
  for (const definition of matches.value) {
    const list = byCategory.get(definition.category) ?? []
    list.push(definition)
    byCategory.set(definition.category, list)
  }
  return [...byCategory].map(([category, items]) => ({ category, label: categoryLabels.value[category], items }))
})

function pick(type: string) {
  emit('pick', type)
  open.value = false
}
</script>

<template>
  <UModal v-model:open="open" :title="t('entries.blocks.picker.title')" :ui="{ content: 'max-w-3xl' }">
    <template #body>
      <UInput
        v-model="search"
        icon="i-lucide-search"
        :placeholder="t('entries.blocks.picker.searchPlaceholder')"
        :aria-label="t('entries.blocks.picker.searchPlaceholder')"
        class="mb-4 w-full"
        autofocus
        @keydown.enter.prevent="matches[0] && pick(matches[0].type)"
      />
      <p v-if="!matches.length" class="text-sm text-muted">
        {{ t('entries.blocks.picker.noMatches') }}
      </p>
      <div v-for="group in groups" :key="group.category" class="mb-4">
        <p class="mb-2 text-xs font-medium tracking-wide text-muted uppercase">
          {{ group.label }}
        </p>
        <div class="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
          <button
            v-for="definition in group.items"
            :key="definition.type"
            type="button"
            class="flex items-start gap-3 rounded-md p-3 text-left ring ring-default hover:bg-elevated hover:ring-primary"
            @click="pick(definition.type)"
          >
            <UIcon :name="definition.icon" class="mt-0.5 size-5 shrink-0 text-primary" />
            <span>
              <span class="block font-medium">{{ definition.label }}</span>
              <span v-if="definition.description" class="block text-sm text-muted">{{ definition.description }}</span>
            </span>
          </button>
        </div>
      </div>
    </template>
  </UModal>
</template>
