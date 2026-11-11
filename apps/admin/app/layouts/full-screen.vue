<script setup lang="ts">
/**
 * A plugin's full-screen page (`fullScreen` in the manifest's `admin.pages`): the whole window, without the sidebar,
 * since the page brings its own header with a way back (the website editor). Like the default layout it says when no
 * background work runs, and keeps the page the plugin's own markup (decision 0009), where its package's stylesheet
 * applies.
 */
const route = useRoute()
const pagePlugin = computed(() => typeof route.meta.plugin === 'string' ? route.meta.plugin : null)
</script>

<template>
  <div class="flex h-dvh flex-col">
    <BackgroundWorkAlert />
    <MaintenanceBanner />
    <LimitsBanner />
    <PluginScope :plugin="pagePlugin">
      <slot />
    </PluginScope>
  </div>
</template>
