<script setup lang="ts">
import { portalTargetInjectionKey } from '@nuxt/ui/composables/usePortal'
import { PLUGIN_ROOT_ATTRIBUTE } from '@shadestack/core/schema'

/**
 * Where a plugin's own markup is (decision 0056): its pages (the layout), widgets, panels and settings sections
 * (PluginPart) render inside `data-shade-plugin="<name>"`, the only place an installed package's stylesheet applies
 * (`shade-plugin build` scopes it there). Its modals, menus and popovers open in a container of its own at the end of
 * the page, marked the same way (`pluginPortal`), and so do the overlays it opens with `useOverlay` (the plugin host).
 * Without a plugin it adds nothing: the admin's own screens keep the admin's portal. `display: contents`: the wrapper
 * takes no room in the layout.
 */
const props = defineProps<{ plugin?: string | null }>()

const parent = inject(portalTargetInjectionKey, undefined)
watch(() => props.plugin, (plugin) => {
  if (plugin) pluginPortal(plugin)
}, { immediate: true, flush: 'sync' })
provide(portalTargetInjectionKey, computed(() => props.plugin ? `#${pluginPortal(props.plugin).id}` : parent?.value ?? 'body'))
provide(PLUGIN_SCOPE_KEY, computed(() => props.plugin ?? null))
</script>

<template>
  <div class="contents" v-bind="plugin ? { [PLUGIN_ROOT_ATTRIBUTE]: plugin } : {}">
    <slot />
  </div>
</template>
