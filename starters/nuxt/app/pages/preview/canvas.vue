<script setup lang="ts">
/**
 * The visual editor's canvas (`/preview/canvas?token=…`): the page's draft with every element marked, inside the
 * admin's frame. `connectCanvas` does the editor's side (its tree and changes, outlines, selection); the site renders
 * each draft at `/preview/canvas/render`. Part of "Pages made in SHADE" (README).
 */
import { connectCanvas } from '@shadestack/client/canvas'

const route = useRoute()
const { data, error } = await useAsyncData('shade-canvas', () => useRequestFetch()('/api/shade-canvas', { query: { token: route.query.token } }))
if (error.value) throw createError({ statusCode: error.value.statusCode ?? 500, statusMessage: error.value.statusMessage, fatal: true })

let canvas: ReturnType<typeof connectCanvas> | undefined
onMounted(() => {
  if (!data.value) return
  canvas = connectCanvas({
    adminOrigin: data.value.adminOrigin,
    async render(body) {
      const response = await fetch('/preview/canvas/render', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      if (response.status === 401) return { error: 'expired' }
      return response.ok ? { html: await response.text() } : { error: 'failed' }
    }
  })
})
onBeforeUnmount(() => canvas?.stop())
</script>

<template>
  <ShadeDocument v-if="data" :head="data.head">
    <main>
      <ShadeTree :result="data.result" />
    </main>
  </ShadeDocument>
</template>
