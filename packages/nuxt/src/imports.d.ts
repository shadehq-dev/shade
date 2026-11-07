/**
 * What the island route (`runtime/island-route.ts`) uses of Nitro's `#imports` (h3's handlers), and the base path's
 * plugin (`runtime/base.ts`) of the app's, which only exist in a Nuxt app's build: typed here so the package checks on
 * its own.
 */
declare module '#imports' {
  import type { App } from 'vue'

  export function defineNuxtPlugin(plugin: (nuxtApp: { vueApp: App }) => void): unknown
  export function useRuntimeConfig(): { app: { baseURL: string } }

  /** h3's event, opaque here: the route only hands it to `toWebRequest`. */
  export interface H3Event {
    readonly __h3Event: unique symbol
  }
  export function defineEventHandler(handler: (event: H3Event) => Promise<Response>): unknown
  export function toWebRequest(event: H3Event): Request
}
