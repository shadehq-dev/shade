<script setup lang="ts">
import type { PresentMember } from '../../shared/presence.ts'

/**
 * The other team members who have the entry open (decision 0010 point 24): their initials in the editor's header
 * (`entry-editor.ts`), the name on hover, and every name for a screen reader. Past three, the rest as a count.
 */
const props = defineProps<{ editor: EntryEditorContext, state: { others: PresentMember[] } }>()
const { t } = useI18n()
const SHOWN = 3
const shown = computed(() => props.state.others.slice(0, SHOWN))
const rest = computed(() => props.state.others.slice(SHOWN))
</script>

<template>
  <div
    v-if="state.others.length"
    role="img"
    :aria-label="t('presence.label', { names: state.others.map(member => member.name).join(', ') })"
    class="flex shrink-0 items-center -space-x-1.5"
    data-testid="entry-presence"
  >
    <UTooltip v-for="member in shown" :key="member.id" :text="member.name">
      <UAvatar :alt="member.name" size="sm" class="ring-2 ring-default" />
    </UTooltip>
    <UTooltip v-if="rest.length" :text="rest.map(member => member.name).join(', ')">
      <UAvatar :text="`+${rest.length}`" size="sm" class="ring-2 ring-default" />
    </UTooltip>
  </div>
</template>
