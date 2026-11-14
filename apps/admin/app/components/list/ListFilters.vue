<script setup lang="ts">
/**
 * A list's filters (lists on a phone, 14 November 2026): one row with the search field and a Filters button that says
 * how many filters are on. The button opens the screen's filter fields (the default slot), stacked and labelled, in a
 * popover, or in a sheet from the bottom on a phone (`usePhone`). Each filter that is on shows as a chip under the
 * row that takes it off, with Clear the filters. `active` names those filters, each with how to take it off; the
 * search is not one of them, since it has its own field. Without `v-model:search` there is no search field.
 */
export interface ActiveFilter {
  /** What the chip says, with the filter's name: "Person: Sam de Vries". */
  label: string
  clear: () => void
}

const search = defineModel<string>('search')
const props = defineProps<{ active: ActiveFilter[], searchPlaceholder?: string }>()
const { t } = useI18n()
const phone = usePhone()
const open = ref(false)

const trigger = computed(() => ({
  'icon': 'i-lucide-sliders-horizontal',
  'color': 'neutral' as const,
  'variant': 'outline' as const,
  'label': t('common.list.filters'),
  'aria-label': props.active.length ? t('common.list.filtersOn', { count: props.active.length }) : t('common.list.filters'),
  'data-testid': 'list-filters-open'
}))

function clearAll() {
  for (const filter of props.active) filter.clear()
}
</script>

<template>
  <div class="flex flex-col gap-2" data-testid="list-filters">
    <div class="flex items-center gap-2">
      <UInput
        v-if="search !== undefined"
        v-model="search"
        icon="i-lucide-search"
        :placeholder="searchPlaceholder"
        :aria-label="searchPlaceholder"
        class="min-w-0 flex-1 sm:max-w-sm"
      />
      <UDrawer
        v-if="phone"
        v-model:open="open"
        direction="bottom"
        :title="t('common.list.filters')"
      >
        <UButton v-bind="trigger">
          <template v-if="active.length" #trailing>
            <UBadge :label="String(active.length)" size="sm" class="rounded-full" />
          </template>
        </UButton>
        <template #body>
          <div class="flex flex-col gap-4">
            <slot />
          </div>
        </template>
        <template #footer>
          <div class="flex justify-end gap-2">
            <UButton
              :label="t('common.list.clearFilters')"
              color="neutral"
              variant="ghost"
              :disabled="!active.length"
              @click="clearAll"
            />
            <UButton :label="t('common.list.done')" @click="open = false" />
          </div>
        </template>
      </UDrawer>
      <UPopover v-else v-model:open="open" :content="{ align: 'end' }">
        <UButton v-bind="trigger">
          <template v-if="active.length" #trailing>
            <UBadge :label="String(active.length)" size="sm" class="rounded-full" />
          </template>
        </UButton>
        <template #content>
          <div class="flex w-80 flex-col gap-4 p-4" role="group" :aria-label="t('common.list.filters')">
            <slot />
            <div class="flex justify-end gap-2">
              <UButton
                :label="t('common.list.clearFilters')"
                color="neutral"
                variant="ghost"
                :disabled="!active.length"
                @click="clearAll"
              />
              <UButton :label="t('common.list.done')" @click="open = false" />
            </div>
          </div>
        </template>
      </UPopover>
    </div>
    <div v-if="active.length" class="flex flex-wrap items-center gap-2" data-testid="list-filters-active">
      <UButton
        v-for="filter in active"
        :key="filter.label"
        :label="filter.label"
        trailing-icon="i-lucide-x"
        color="neutral"
        variant="subtle"
        size="xs"
        :aria-label="t('common.list.removeFilter', { filter: filter.label })"
        @click="filter.clear()"
      />
      <UButton
        :label="t('common.list.clearFilters')"
        color="neutral"
        variant="link"
        size="xs"
        @click="clearAll"
      />
    </div>
  </div>
</template>
