/**
 * What the module's server routes and plugin (`runtime/server/island-route.ts`, `rebuild-route.ts`, `preview-policy.ts`)
 * use of h3 and Nitro's runtime (`nitropack/runtime`), and the base path's plugin (`runtime/base.ts`) of the app's
 * `#imports`, which only exist in a Nuxt app's build: typed here so the package checks on its own. In a Nuxt app the
 * real types apply (the server code lives in `runtime/server`, which Nuxt checks as server code).
 */
/** Nitro's flag for a development server, in the server plugin. */
interface ImportMeta {
  readonly dev?: boolean
}

declare module '#imports' {
  import type { App } from 'vue'

  export function defineNuxtPlugin(plugin: (nuxtApp: { vueApp: App }) => void): unknown
  export function useRuntimeConfig(): { app: { baseURL: string } }
}

declare module 'h3' {
  /** h3's event, opaque here: the routes only hand it to h3's helpers. */
  export interface H3Event {
    readonly __h3Event: unique symbol
  }
  export function defineEventHandler(handler: (event: H3Event) => Promise<Response> | Response): unknown
  export function toWebRequest(event: H3Event): Request
  export function getRequestURL(event: H3Event): URL
  export function setResponseHeader(event: H3Event, name: string, value: string): void
}

declare module 'nitropack/runtime' {
  import type { H3Event } from 'h3'

  export function useRuntimeConfig(): { app: { baseURL: string } }

  /** Nitro's storage, as far as the rebuild route clears it. */
  export function useStorage(base: string): { getKeys: (base: string) => Promise<string[]>, removeItem: (key: string) => Promise<void> }

  /** The parts of the page Nuxt's renderer hands `render:html`. */
  export interface RenderHtmlContext {
    head: string[]
    body: string[]
    bodyAppend: string[]
  }
  export function defineNitroPlugin(plugin: (nitroApp: {
    hooks: { hook: (name: 'render:html', hook: (html: RenderHtmlContext, context: { event: H3Event, streaming?: boolean }) => void) => unknown }
  }) => void): unknown
}
