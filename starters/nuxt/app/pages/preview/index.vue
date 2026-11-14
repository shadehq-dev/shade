<script setup lang="ts">
/**
 * The editor's Preview: a page's saved draft at `/preview?token=…` (a signed token of ten minutes, checked by SHADE).
 * `@shadestack/nuxt` gives the page its headers and policy. Part of "Pages made in SHADE" (README).
 */
const route = useRoute()
const { data, error } = await useAsyncData('shade-preview', () => useRequestFetch()('/api/shade-preview', { query: { token: route.query.token } }))
if (error.value) throw createError({ statusCode: error.value.statusCode ?? 500, statusMessage: error.value.statusMessage, fatal: true })
</script>

<template>
  <ShadePage v-if="data" :page="data" />
</template>
