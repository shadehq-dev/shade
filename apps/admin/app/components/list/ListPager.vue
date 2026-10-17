<script setup lang="ts">
/** A list's pager (frontend plan step 4): right-aligned, and only when the list has more than one page. */
const page = defineModel<number>('page', { required: true })
defineProps<{ total: number, perPage: number }>()
</script>

<template>
  <div v-if="total > perPage" class="flex justify-end">
    <UPagination v-model:page="page" :items-per-page="perPage" :total="total" />
  </div>
</template>
