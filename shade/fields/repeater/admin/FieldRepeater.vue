<script setup lang="ts">
import { fieldShown, type FieldOf } from '../../descriptor'

type Item = Record<string, unknown>

/**
 * List of items, each edited with the nested `field.fields` via FieldRenderer.
 * - Collapsible items titled by `item[field.itemLabel]` (a select by its option's label; fallback "Item N"); new items open
 *   expanded.
 * - Add (each field's empty value), remove, move up/down (drag and drop arrives with the visual editor).
 * - Add is disabled at `field.max`. Remove works below `field.min` too (a draft may be incomplete; `min` is enforced
 *   when publishing), with a hint while there are fewer items.
 * - Every change emits a new array; the model is never mutated in place.
 * - In another language than the default the items are fixed: only their text changes (decision 0005).
 */
const props = defineProps<{ field: FieldOf<'repeater'>, path?: string }>()
const model = defineModel<Item[] | null>({ default: () => [] })
const { t } = useI18n()
const fixed = computed(() => !!useFieldTranslating().value)

const items = computed<Item[]>(() => model.value ?? [])
const atMax = computed(() => props.field.max !== undefined && items.value.length >= props.field.max)
/** Fewer items than publishing needs. */
const belowMin = computed(() => props.field.min !== undefined && items.value.length < props.field.min)

// Open/closed per item, kept by index (moves swap them along).
const open = ref<boolean[]>(items.value.map(() => false))

const toLabel = useLabel()

function titleOf(item: Item, index: number): string {
  const name = props.field.itemLabel
  const value = name ? item[name] : undefined
  // A choice is titled by its option's label, not its stored value.
  const choice = props.field.fields.find(field => field.name === name)
  const option = choice?.kind === 'select' ? choice.options.find(entry => entry.value === value) : undefined
  const label = option ? toLabel(option.label) : value
  return typeof label === 'string' && label.trim() ? label : t('app.fields.repeater.item', { number: index + 1 })
}

function updateItem(index: number, name: string, value: unknown) {
  model.value = items.value.with(index, { ...items.value[index], [name]: value })
}

function add() {
  if (atMax.value) return
  model.value = [...items.value, emptyItem(props.field.fields)]
  open.value = [...open.value, true]
}

const undoToast = useUndoToast()
function remove(index: number) {
  const [row, wasOpen, label] = [items.value[index], open.value[index] ?? false, titleOf(items.value[index]!, index)]
  model.value = items.value.filter((_, i) => i !== index)
  open.value = open.value.filter((_, i) => i !== index)
  undoToast(t('app.fields.repeater.removed', { label }), () => {
    model.value = items.value.toSpliced(index, 0, row!)
    open.value = open.value.toSpliced(index, 0, wasOpen)
  })
}

function move(index: number, by: -1 | 1) {
  const target = index + by
  if (target < 0 || target >= items.value.length) return
  const next = [...items.value]
  ;[next[index], next[target]] = [next[target]!, next[index]!]
  const nextOpen = [...open.value]
  ;[nextOpen[index], nextOpen[target]] = [nextOpen[target] ?? false, nextOpen[index] ?? false]
  model.value = next
  open.value = nextOpen
}

const childPath = (index: number, name: string) => `${props.path ?? props.field.name}.${index}.${name}`
</script>

<template>
  <div class="flex flex-col gap-2">
    <div
      v-for="(item, index) in items"
      :key="index"
      class="rounded-md ring ring-default"
    >
      <div class="flex items-center gap-1 px-2 py-1.5">
        <UButton
          :icon="open[index] ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
          color="neutral"
          variant="ghost"
          size="sm"
          :aria-label="open[index] ? t('app.fields.repeater.collapse') : t('app.fields.repeater.expand')"
          :title="open[index] ? t('app.fields.repeater.collapse') : t('app.fields.repeater.expand')"
          @click="open[index] = !open[index]"
        />
        <button type="button" class="min-w-0 flex-1 truncate text-left text-sm font-medium" @click="open[index] = !open[index]">
          {{ titleOf(item, index) }}
        </button>
        <template v-if="!fixed">
          <UButton
            icon="i-lucide-arrow-up"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="t('app.fields.repeater.moveUp')"
            :title="t('app.fields.repeater.moveUp')"
            :disabled="index === 0"
            @click="move(index, -1)"
          />
          <UButton
            icon="i-lucide-arrow-down"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="t('app.fields.repeater.moveDown')"
            :title="t('app.fields.repeater.moveDown')"
            :disabled="index === items.length - 1"
            @click="move(index, 1)"
          />
          <UButton
            icon="i-lucide-trash"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="t('common.actions.remove')"
            :title="t('common.actions.remove')"
            @click="remove(index)"
          />
        </template>
      </div>
      <div v-if="open[index]" class="flex flex-col gap-3 border-t border-default p-3">
        <FieldRenderer
          v-for="child in field.fields.filter(candidate => fieldShown(candidate, item))"
          :key="child.name"
          :field="child"
          :path="childPath(index, child.name)"
          :model-value="item[child.name]"
          @update:model-value="updateItem(index, child.name, $event)"
        />
      </div>
    </div>
    <UButton
      v-if="!fixed"
      color="neutral"
      variant="outline"
      icon="i-lucide-plus"
      :label="field.addLabel ?? t('app.fields.repeater.add')"
      :disabled="atMax"
      class="w-fit"
      @click="add"
    />
    <p v-if="atMax && !fixed" class="text-xs text-muted">
      {{ t('app.fields.repeater.max', { max: field.max }) }}
    </p>
    <p v-if="belowMin && !fixed" class="text-xs text-warning">
      {{ t('app.fields.repeater.min', { min: field.min }) }}
    </p>
  </div>
</template>
