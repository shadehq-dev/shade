<script setup lang="ts">
import { titleFieldOf, type FieldAccess, type FieldRules } from '../../../../../features/entries/shared/index.ts'

/**
 * A custom role's field rules (decision 0010 point 18): per collection, expanded, each top-level field as Edit, Read
 * only or Hidden. Edit is the collection's own permission, so it is never kept: a role without rules changes nothing.
 * Fields inside a group, repeater or blocks field follow theirs. A collection's title field can't be Hidden (it shows in
 * pickers, the trash and the audit log), only Read only: the server refuses it too (`fieldRuleProblem`).
 */
const props = defineProps<{
  /** The collections whose fields may get rules: those the role may read. */
  collections: readonly { slug: string, labels: { plural: string }, fields: readonly { name: string, label: string }[] }[]
}>()
const rules = defineModel<FieldRules>({ required: true })

const { t } = useI18n()

/** The three choices; for the collection's title field, Hidden disabled with the reason. */
function optionsFor(collection: string, field: string) {
  const title = titleFieldOf(collection) === field
  return (['edit', 'read', 'hidden'] as const).map(value => ({
    value,
    label: t(`team.customRoles.access.${value}`),
    ...(title && value === 'hidden' ? { disabled: true, description: t('team.customRoles.titleNotHidden') } : {})
  }))
}

const accessOf = (collection: string, field: string): FieldAccess => rules.value[collection]?.[field] ?? 'edit'
const countOf = (collection: string) => Object.keys(rules.value[collection] ?? {}).length

function set(collection: string, field: string, access: FieldAccess) {
  const fields = Object.fromEntries(Object.entries(rules.value[collection] ?? {}).filter(([name]) => name !== field))
  if (access !== 'edit') fields[field] = access
  const others = Object.fromEntries(Object.entries(rules.value).filter(([slug]) => slug !== collection))
  rules.value = Object.keys(fields).length ? { ...others, [collection]: fields } : others
}

const isAccess = (value: unknown): value is FieldAccess => value === 'edit' || value === 'read' || value === 'hidden'
</script>

<template>
  <div class="flex flex-col gap-2">
    <details
      v-for="collection in props.collections"
      :key="collection.slug"
      class="rounded-xl ring ring-default"
      :data-testid="`role-fields-${collection.slug}`"
    >
      <summary class="cursor-pointer px-3 py-2 font-medium">
        {{ t('team.customRoles.fieldsOf', { collection: collection.labels.plural }) }}
        <span v-if="countOf(collection.slug)" class="text-xs font-normal text-muted">
          · {{ t('team.customRoles.fieldsChanged', { count: countOf(collection.slug) }, countOf(collection.slug)) }}
        </span>
      </summary>
      <div class="flex flex-col gap-3 px-3 pb-3">
        <URadioGroup
          v-for="field in collection.fields"
          :key="field.name"
          :legend="field.label"
          orientation="horizontal"
          size="sm"
          :items="optionsFor(collection.slug, field.name)"
          :model-value="accessOf(collection.slug, field.name)"
          :data-testid="`role-field-${collection.slug}-${field.name}`"
          @update:model-value="isAccess($event) && set(collection.slug, field.name, $event)"
        />
      </div>
    </details>
  </div>
</template>
