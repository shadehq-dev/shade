<script setup lang="ts">
/**
 * Pages made in SHADE's visual editor (the website plugin), at their paths in every language: `/about`, `/en/about`.
 * Part of "Pages made in SHADE" (README). Pages written by hand at the same path win.
 */
const route = useRoute()
// `useRequestFetch` passes the visitor's cookie on when Nuxt renders on the server, so a server island sees them.
const requestFetch = useRequestFetch()
const { data, error } = await useAsyncData(`page:${route.path}`, () => requestFetch('/api/shade-page', { query: { path: route.path } }))
if (error.value) throw createError({ statusCode: error.value.statusCode ?? 500, fatal: true })
</script>

<template>
  <ShadePage v-if="data" :page="data" />
</template>
