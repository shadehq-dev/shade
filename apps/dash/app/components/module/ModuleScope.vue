<script setup lang="ts">
import { portalTargetInjectionKey } from '@nuxt/ui/composables/usePortal'
import { MODULE_ROOT_ATTRIBUTE } from '@shadestack/core/schema'

/**
 * Where a module's own markup is (decision 0012): its pages (the layout), widgets, panels and settings sections
 * (ModulePart) render inside `data-shade-module="<name>"`, the only place a server package's stylesheet applies
 * (`shade-module build` scopes it there). Its modals, menus and popovers open in a container of its own at the end of
 * the page, marked the same way (`modulePortal`), and so do the overlays it opens with `useOverlay` (the module host).
 * Without a module it adds nothing: the admin's own screens keep the admin's portal. `display: contents`: the wrapper
 * takes no room in the layout.
 */
const props = defineProps<{ plugin?: string | null }>()

const parent = inject(portalTargetInjectionKey, undefined)
watch(() => props.plugin, (plugin) => {
  if (plugin) modulePortal(plugin)
}, { immediate: true, flush: 'sync' })
provide(portalTargetInjectionKey, computed(() => props.plugin ? `#${modulePortal(props.plugin).id}` : parent?.value ?? 'body'))
provide(PLUGIN_SCOPE_KEY, computed(() => props.plugin ?? null))
</script>

<template>
  <div class="contents" v-bind="plugin ? { [MODULE_ROOT_ATTRIBUTE]: plugin } : {}">
    <slot />
  </div>
</template>
