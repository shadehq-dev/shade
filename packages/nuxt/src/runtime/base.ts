import { SHADE_BASE } from '../tree.ts'
import { defineNuxtPlugin, useRuntimeConfig } from '#imports'

/*
 * The plugin the module adds (decision 0017): gives every `ShadeTree` the app's base path (`app.baseURL`, as set in
 * `nuxt.config` or `NUXT_APP_BASE_URL`), so a static page's deferred server islands are asked for at
 * `<baseURL>shade-island`, where Nitro serves the module's island route.
 */
export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.provide(SHADE_BASE, useRuntimeConfig().app.baseURL)
})
