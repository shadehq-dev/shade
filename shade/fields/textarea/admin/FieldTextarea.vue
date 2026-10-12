<script setup lang="ts">
import type { FieldOf } from '../../../features/entries/shared/fields'
import { linesOf } from '../shared'

/**
 * A long text. A `lines` textarea (a choice list) is translated line by line (decision 7): in another language each
 * line of the default language gets an input of its own, with that line next to it, so the number and order of the
 * lines stay the same (they are matched by position).
 */
const props = defineProps<{ field: FieldOf<'textarea'>, path?: string }>()
const model = defineModel<string>()
const { t } = useI18n()
const translating = useFieldTranslating()

/** The default language's lines, when this field is translated line by line. */
const originals = computed(() => (props.field.lines && translating.value?.defaultAt ? linesOf(translating.value.defaultAt(props.path ?? props.field.name)) : null))
const current = computed(() => linesOf(model.value))
function setLine(index: number, value: string) {
  const next = originals.value!.map((_, at) => (at === index ? value : current.value[at] ?? ''))
  model.value = next.join('\n')
}
</script>

<template>
  <div v-if="originals?.length" class="flex flex-col gap-2" data-testid="lines-translation">
    <div v-for="(original, index) in originals" :key="index" class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
      <span class="truncate text-sm text-muted" :title="original">{{ original }}</span>
      <UInput
        :model-value="current[index] ?? ''"
        :aria-label="t('app.fields.lineTranslation', { line: original })"
        class="w-full"
        @update:model-value="setLine(index, String($event))"
      />
    </div>
  </div>
  <UTextarea
    v-else
    v-model="model"
    :placeholder="field.placeholder"
    :maxlength="field.maxLength"
    :rows="field.rows ?? 3"
    autoresize
    class="w-full"
  />
</template>
