<script setup lang="ts">
/** One published entry, by id or by the collection's slug field: its text and number fields. 404 when there is none. */
const route = useRoute()
const { data, error } = await useFetch(`/api/collections/${encodeURIComponent(String(route.params.collection))}/${encodeURIComponent(String(route.params.entry))}`)
if (error.value) throw createError({ statusCode: error.value.statusCode ?? 500, fatal: true })
useHead({ title: () => data.value?.title ?? '' })
</script>

<template>
  <main v-if="data">
    <h1>{{ data.title }}</h1>
    <dl>
      <template v-for="[name, value] in data.fields" :key="name">
        <dt>{{ name }}</dt>
        <dd>{{ value }}</dd>
      </template>
    </dl>
    <p><NuxtLink :to="`/collections/${encodeURIComponent(data.collection)}`">All of {{ data.collection }}</NuxtLink></p>
  </main>
</template>
