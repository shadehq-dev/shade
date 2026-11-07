<script setup lang="ts">
import type { TreeChange } from '@shadestack/tree'

/**
 * A node tree's changes as a list (a json field holding one) (editor plan C8): a badge (added, removed, moved, changed), the node (an element's
 * tag, a component's name, or what it is) with its first words, and the names of what changed in it. Used by the
 * version history, the reviews and the AI changes, with `more` saying how many were left out.
 */
defineProps<{
  changes: readonly TreeChange[]
  more?: number
}>()

const { t, te } = useI18n()

const kindColor = (change: TreeChange) => ({ added: 'success', removed: 'error', moved: 'neutral', changed: 'warning' } as const)[change.kind]
function nodeLabel(change: TreeChange): string {
  const node = change.node
  if (node.type === 'element') return `<${node.tag}>`
  if (node.type === 'component') return node.component ?? ''
  return t(`entries.changes.nodes.${node.type}`)
}
/** A changed field in words: `value.nl` is the text in nl, `attributes.href` the href, `props.title` the title. */
function fieldLabel(field: string): string {
  const [base, key] = field.split('.') as [string, string | undefined]
  if (base === 'value') return key ? t('entries.changes.fields.valueIn', { language: key }) : t('entries.changes.fields.value')
  if ((base === 'attributes' || base === 'props' || base === 'state') && key) return key
  return te(`entries.changes.fields.${base}`) ? t(`entries.changes.fields.${base}`) : base
}
const fieldsOf = (change: TreeChange) => [...new Set((change.fields ?? []).map(fieldLabel))].join(', ')
</script>

<template>
  <div class="flex flex-col gap-2" data-testid="tree-changes">
    <ul class="flex flex-col gap-2">
      <li v-for="(change, index) in changes" :key="`${change.kind}-${change.node.id}-${index}`" class="flex items-start gap-2 text-sm">
        <UBadge
          :color="kindColor(change)"
          variant="subtle"
          :label="t(`entries.changes.${change.kind}`)"
          class="shrink-0"
        />
        <span class="min-w-0">
          <span class="font-medium">{{ nodeLabel(change) }}</span>
          <span v-if="change.node.text" class="text-muted"> “{{ change.node.text }}”</span>
          <span v-if="change.kind === 'changed'" class="text-muted"> · {{ fieldsOf(change) }}</span>
        </span>
      </li>
    </ul>
    <p v-if="more" class="text-sm text-muted">
      {{ t('entries.changes.more', { count: more }) }}
    </p>
    <p class="text-xs text-muted">
      {{ t('entries.changes.treeNote') }}
    </p>
  </div>
</template>
