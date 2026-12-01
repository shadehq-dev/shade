<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'
import { pickLinkProps } from '@nuxt/ui/runtime/utils/link'

/**
 * A link in a rail popover of a section (Content, Customers), made as Nuxt UI makes the links of its own popovers: the
 * link's own props pass through (exact, target, aria-* and data-*), its class and its external icon stay, and choosing
 * it runs the item's `onSelect` and closes the popover.
 */
const props = defineProps<{
  item: NavigationMenuItem
  /** The navigation menu's styles, as its slot hands them out. */
  ui: Record<string, (options?: Record<string, unknown>) => string>
  close: () => void
}>()

function select(event: Event) {
  props.item.onSelect?.(event)
  props.close()
}
</script>

<template>
  <ULink
    v-slot="{ active, ...slotProps }"
    v-bind="pickLinkProps(item)"
    custom
  >
    <ULinkBase
      v-bind="slotProps"
      data-slot="childLink"
      :class="ui.childLink!({ class: item.class, active })"
      @click="select"
    >
      <UIcon
        v-if="typeof item.icon === 'string'"
        :name="item.icon"
        data-slot="childLinkIcon"
        :class="ui.childLinkIcon!({ active })"
      />
      <span data-slot="childLinkLabel" :class="ui.childLinkLabel!({ active })">
        {{ item.label }}
        <UIcon
          v-if="item.target === '_blank'"
          name="i-lucide-arrow-up-right"
          data-slot="childLinkLabelExternalIcon"
          :class="ui.childLinkLabelExternalIcon!({ active })"
        />
      </span>
    </ULinkBase>
  </ULink>
</template>
