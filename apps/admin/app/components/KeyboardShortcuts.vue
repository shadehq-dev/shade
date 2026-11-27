<script setup lang="ts">
/**
 * The keyboard shortcuts that work on every screen (`?`, or the account menu's "Keyboard shortcuts"): search, the `g`
 * shortcuts to screens and closing. `screens` are the core entries with a shortcut this team member sees.
 */
const props = defineProps<{
  screens: readonly { label: string, shortcut: string }[]
}>()
const open = defineModel<boolean>('open', { default: false })
const { t } = useI18n()

/** Each shortcut's keys, pressed together (`meta k`) or one after the other (`g` then `h`). */
interface Row { keys: string[], after?: true, label: string }
const rows = computed<Row[]>(() => [
  { keys: ['meta', 'k'], label: t('app.shortcuts.search') },
  { keys: ['g', 'h'], after: true, label: t('app.shortcuts.goHome') },
  ...props.screens.map(screen => ({ keys: screen.shortcut.split('-'), after: true as const, label: t('app.shortcuts.goTo', { screen: screen.label }) })),
  { keys: ['?'], label: t('app.shortcuts.help') },
  { keys: ['escape'], label: t('app.shortcuts.close') }
])
</script>

<template>
  <UModal v-model:open="open" :title="t('app.shortcuts.title')" :description="t('app.shortcuts.description')">
    <template #body>
      <dl class="flex flex-col divide-y divide-default" data-testid="keyboard-shortcuts">
        <div v-for="row in rows" :key="row.label" class="flex items-center justify-between gap-4 py-2 text-sm">
          <dt class="text-default">
            {{ row.label }}
          </dt>
          <dd class="flex shrink-0 items-center gap-1 text-muted">
            <template v-for="(key, index) in row.keys" :key="key">
              <span v-if="row.after && index > 0" class="text-xs">{{ t('app.shortcuts.then') }}</span>
              <UKbd :value="key" />
            </template>
          </dd>
        </div>
      </dl>
    </template>
  </UModal>
</template>
