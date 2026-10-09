<script setup lang="ts">
import type { BlockNode } from '../../../../blocks/types'
import type { FieldDescriptor } from '../../../entries/shared/fields'

/**
 * The Data section of a data block in the inspector (decision 0013): which source it shows and that source's
 * settings (sort, limit, filters), generated from the source's parameters. Changing the source resets the
 * settings to its defaults. Bindings of the blocks inside are set on those blocks.
 */
const props = defineProps<{ block: BlockNode }>()
const emit = defineEmits<{ update: [props: Record<string, unknown>] }>()

const { t, te } = useI18n()
const { sources, byName, load } = useDataSources()
await load().catch(() => null)

const source = computed(() => byName.value.get(String(props.block.props.source ?? '')))
const items = computed(() => (sources.value ?? []).map(entry => ({ label: entry.label, value: entry.name, description: entry.description })))
const parameters = computed(() => (props.block.props.parameters ?? {}) as Record<string, unknown>)
const translate = (text: string | undefined) => (text && te(text) ? t(text) : text)
const translated = (field: FieldDescriptor): FieldDescriptor => ({ ...field, label: translate(field.label) ?? field.name, help: translate(field.help) })

provideFieldContext(ref([]), parameters)

function chooseSource(name: string) {
  const chosen = byName.value.get(name)
  const defaults = Object.fromEntries((chosen?.parameters ?? []).map(field => [field.name, field.defaultValue ?? null]))
  emit('update', { source: name, parameters: defaults })
}

function setParameter(name: string, value: unknown) {
  emit('update', { parameters: { ...parameters.value, [name]: value } })
}
</script>

<template>
  <div class="flex flex-col gap-4 rounded-md bg-elevated/50 p-3" data-testid="data-block-settings">
    <UFormField :label="t('data.source')" :help="source?.description ?? t('data.sourceHelp')">
      <USelect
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
  </div>
</template>
