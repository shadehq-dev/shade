<script setup lang="ts">
/** A collection's published entries (a collection with a public API); 404 for any other. */
const route = useRoute()
const { data, error } = await useFetch(`/api/collections/${encodeURIComponent(String(route.params.collection))}`)
if (error.value) throw createError({ statusCode: error.value.statusCode ?? 500, fatal: true })
useHead({ title: () => data.value?.collection ?? '' })
</script>

<template>
  <main v-if="data">
    <h1>{{ data.collection }}</h1>
    <p v-if="data.entries.length === 0">
      Nothing published yet.
    </p>
    <ul v-else>
      <li v-for="entry in data.entries" :key="entry.id">
        <NuxtLink :to="`/collections/${encodeURIComponent(data.collection)}/${encodeURIComponent(entry.id)}`">{{ entry.title }}</NuxtLink>
      </li>
    </ul>
  </main>
</template>
