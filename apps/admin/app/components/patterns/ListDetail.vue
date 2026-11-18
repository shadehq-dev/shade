<script setup lang="ts">
/**
 * A list and its selected item (an admin pattern, decision 0009 point 16): orders, a day's bookings, form submissions.
 * The default slot is the list (a `UTable` keeps `wideOnly` and `phoneLine`), the `detail` slot the item, under its
 * `title` and `description`. From Tailwind's `lg` (64rem) the item opens beside the list and takes the focus, Escape or
 * the close button closes it and the focus goes back to where it was; narrower, it opens as a sheet (Nuxt UI's
 * slideover, from below on a phone). `v-model:open` says whether an item is shown; the screen keeps which one.
 */
const open = defineModel<boolean>('open', { default: false })
withDefaults(defineProps<{ title?: string, description?: string }>(), { title: '', description: undefined })
defineSlots<{ default: () => unknown, detail: () => unknown }>()
const { t } = useI18n()
const id = useId()
const phone = usePhone()

const query = window.matchMedia('(width >= 64rem)')
const wide = ref(query.matches)
useEventListener(query, 'change', (event: MediaQueryListEvent) => {
  wide.value = event.matches
})

const aside = useTemplateRef<HTMLElement>('aside')
let returnTo: HTMLElement | null = null
watch([open, wide], async ([isOpen, isWide], [wasOpen]) => {
  if (!isWide) return
  if (isOpen && !wasOpen) {
    returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    aside.value?.focus()
  } else if (!isOpen && wasOpen) {
    returnTo?.focus()
    returnTo = null
  }
}, { flush: 'post' })
</script>

<template>
  <div class="grid items-start gap-4" :class="{ 'grid-cols-[minmax(0,1fr)_minmax(22rem,28rem)]': open && wide }">
    <div class="min-w-0">
      <slot />
    </div>
    <aside
      v-if="open && wide"
      ref="aside"
      tabindex="-1"
      :aria-labelledby="`${id}-title`"
      class="sticky top-0 flex max-h-[calc(100dvh-8rem)] flex-col overflow-hidden rounded-xl border border-default bg-default outline-none focus-visible:ring-2 focus-visible:ring-(--ui-primary)"
      data-slot="detail"
      @keydown.esc="open = false"
    >
      <header class="flex items-start gap-2 border-b border-default p-4">
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 :id="`${id}-title`" class="font-semibold text-highlighted">
            {{ title }}
          </h2>
          <p v-if="description" class="text-sm text-muted">
            {{ description }}
          </p>
        </div>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          :aria-label="t('common.patterns.listDetail.close')"
          @click="open = false"
        />
      </header>
      <div class="overflow-y-auto p-4">
        <slot name="detail" />
      </div>
    </aside>
    <USlideover
      v-if="!wide"
      v-model:open="open"
      :title="title"
      :description="description"
      :side="phone ? 'bottom' : 'right'"
    >
      <template #body>
        <slot name="detail" />
      </template>
    </USlideover>
  </div>
</template>
