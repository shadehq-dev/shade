<script setup lang="ts">
import type { BlockNode } from '../../../../blocks/types'
import type { FieldDescriptor } from '../../../entries/shared/fields'
import { SHOWABLE_KINDS } from '../../shared/sources'

/**
 * The Data section of a data block in the inspector (decision 0013): which source it shows and that source's
 * settings (sort, limit, filters), generated from the source's parameters. Changing the source resets the
 * settings to its defaults.
 * - A List repeats the blocks inside it; their bindings are set on those blocks.
 * - A block that shows fields (Cards) also gets "What to show": which item fields, in what order, with what
 *   labels. A new source starts with its first three fields.
 */
/** `fixedSource`: the block always shows this source (the product grid, decision 20): shown, not chosen. */
const props = defineProps<{ block: BlockNode, showsFields?: boolean, fixedSource?: string }>()
const emit = defineEmits<{ update: [props: Record<string, unknown>] }>()

interface Shown { field: string, label: string }

const { t } = useI18n()
const { sources, byName, load } = useDataSources()
await load().catch(() => null)

const source = computed(() => byName.value.get(String(props.block.props.source ?? '')))
const items = computed(() => (sources.value ?? []).map(entry => ({ label: entry.label, value: entry.name, description: entry.description })))
const parameters = computed(() => (props.block.props.parameters ?? {}) as Record<string, unknown>)
// Translation keys and plain definition texts alike (known issue 3.3).
const toLabel = useLabel()
const translate = (text: string | undefined) => (text ? toLabel(text) : text)
const translated = (field: FieldDescriptor): FieldDescriptor => ({
  ...field,
  label: translate(field.label) ?? field.name,
  help: translate(field.help),
  ...(field.kind === 'select' ? { options: field.options.map(option => ({ ...option, label: translate(option.label) ?? option.value })) } : {})
} as FieldDescriptor)

provideFieldContext(ref([]), parameters)

/** Item fields a block can show by themselves. */
const showable = computed(() => (source.value?.item ?? []).filter(field => SHOWABLE_KINDS.has(field.kind)))
const show = computed(() => (Array.isArray(props.block.props.show) ? props.block.props.show : []) as Shown[])
const fieldLabel = (name: string) => showable.value.find(field => field.name === name)?.label ?? name
const addable = computed(() => showable.value.filter(field => !show.value.some(entry => entry.field === field.name)).map(field => ({ label: field.label ?? field.name, value: field.name })))

function chooseSource(name: string) {
  const chosen = byName.value.get(name)
  const defaults = Object.fromEntries((chosen?.parameters ?? []).map(field => [field.name, field.defaultValue ?? null]))
  const fields = props.showsFields
    ? { show: (chosen?.item ?? []).filter(field => SHOWABLE_KINDS.has(field.kind)).slice(0, 3).map(field => ({ field: field.name, label: '' })) }
    : {}
  emit('update', { source: name, parameters: defaults, ...fields })
}

function setParameter(name: string, value: unknown) {
  emit('update', { parameters: { ...parameters.value, [name]: value } })
}

function setShow(next: Shown[]) {
  emit('update', { show: next })
}

function move(index: number, by: -1 | 1) {
  const next = [...show.value]
  const [entry] = next.splice(index, 1)
  next.splice(index + by, 0, entry!)
  setShow(next)
}
</script>

<template>
  <div class="flex flex-col gap-4 rounded-md bg-elevated/50 p-3" data-testid="data-block-settings">
    <UFormField :label="t('data.source')" :help="source?.description ?? t(showsFields ? 'data.sourceHelpFields' : 'data.sourceHelp')">
      <p v-if="fixedSource" class="text-sm" data-testid="fixed-source">
        {{ source?.label ?? fixedSource }}
      </p>
      <USelect
        v-else
        :model-value="String(block.props.source ?? '') || undefined"
        :items="items"
        value-key="value"
        :placeholder="t('data.chooseSource')"
        class="w-full"
        @update:model-value="chooseSource(String($event))"
      />
    </UFormField>
    <FieldRenderer
      v-for="field in source?.parameters ?? []"
      :key="field.name"
      :field="translated(field)"
      :model-value="parameters[field.name]"
      @update:model-value="setParameter(field.name, $event)"
    />

    <fieldset v-if="showsFields && source" class="flex flex-col gap-2" data-testid="data-show">
      <legend class="mb-1 text-sm font-medium text-highlighted">
        {{ t('data.show.title') }}
      </legend>
      <p v-if="!show.length" class="text-sm text-muted">
        {{ t('data.show.none') }}
      </p>
      <div
        v-for="(entry, index) in show"
        :key="entry.field"
        class="flex items-center gap-1"
        :data-testid="`data-show-${entry.field}`"
      >
        <UInput
          :model-value="entry.label"
          :placeholder="fieldLabel(entry.field)"
          :aria-label="t('data.show.label', { field: fieldLabel(entry.field) })"
          class="flex-1"
          @update:model-value="setShow(show.map((item, at) => at === index ? { ...item, label: String($event) } : item))"
        />
        <UButton
          icon="i-lucide-arrow-up"
          color="neutral"
          variant="ghost"
          size="sm"
          :disabled="index === 0"
          :aria-label="t('data.show.up', { field: fieldLabel(entry.field) })"
          @click="move(index, -1)"
        />
        <UButton
          icon="i-lucide-arrow-down"
          color="neutral"
          variant="ghost"
          size="sm"
          :disabled="index === show.length - 1"
          :aria-label="t('data.show.down', { field: fieldLabel(entry.field) })"
          @click="move(index, 1)"
        />
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          :aria-label="t('data.show.remove', { field: fieldLabel(entry.field) })"
          @click="setShow(show.filter((_, at) => at !== index))"
        />
      </div>
      <USelect
        v-if="addable.length && show.length < 12"
        :model-value="undefined"
        :items="addable"
        value-key="value"
        :placeholder="t('data.show.add')"
        :aria-label="t('data.show.add')"
        class="w-full"
        @update:model-value="setShow([...show, { field: String($event), label: '' }])"
      />
      <p class="text-xs text-muted">
        {{ t('data.show.help') }}
      </p>
    </fieldset>
  </div>
</template>
