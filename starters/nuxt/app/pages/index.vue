<script setup lang="ts">
/**
 * The home page, written by hand: the site's name and languages from SHADE's settings. With the visual editor
 * (README: "Pages made in SHADE"), delete this file so the editor's home page shows at `/`.
 */
const { data } = await useFetch('/api/site')
useHead({ title: () => data.value?.siteName ?? '' })
</script>

<template>
  <main v-if="data">
    <h1>{{ data.siteName }}</h1>
    <p>
      This page reads SHADE's settings. A collection with a public API lists its published entries at
      <code>/collections/&lt;its slug&gt;</code>.
    </p>
    <p>Languages: {{ data.languages.join(', ') }}</p>
  </main>
</template>
