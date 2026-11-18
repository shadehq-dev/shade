<script setup lang="ts">
/**
 * A page made in SHADE (`pageData` on the server): its head, its header, the page, its footer and their interactions.
 * Part of "Pages made in SHADE" (README).
 */
import type { RenderResult } from '@shadestack/nuxt'

const props = defineProps<{
  page: {
    head: { locale: string, mode: 'light' | 'dark' | null, modeScript: string | null, styles: string, theme: string }
    seo: { title: string, description?: string | null | undefined, noindex?: boolean | undefined }
    hiddenTitle: string | null
    result: RenderResult
    header: RenderResult | null
    footer: RenderResult | null
    interactions: unknown
  }
}>()

useSeoMeta({
  title: () => props.page.seo.title,
  description: () => props.page.seo.description ?? undefined,
  robots: () => (props.page.seo.noindex ? 'noindex, nofollow' : undefined)
})
</script>

<template>
  <ShadeDocument :head="page.head">
    <ShadeTree v-if="page.header" :result="page.header" />
    <main id="content">
      <h1 v-if="page.hiddenTitle" class="shade-visually-hidden">
        {{ page.hiddenTitle }}
      </h1>
      <ShadeTree :result="page.result" :interactions="page.interactions" />
    </main>
    <ShadeTree v-if="page.footer" :result="page.footer" />
  </ShadeDocument>
</template>
