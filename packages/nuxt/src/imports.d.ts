/**
 * What the module's server routes and plugin (`runtime/island-route.ts`, `runtime/rebuild-route.ts`,
 * `runtime/preview-policy.ts`) use of Nitro's `#imports` (h3's handlers, its storage and hooks), and the base path's
 * plugin (`runtime/base.ts`) of the app's, which only exist in a Nuxt app's build: typed here so the package checks on
 * its own.
 */
/** Nitro's flag for a development server, in the server plugin. */
interface ImportMeta {
  readonly dev?: boolean
}

declare module '#imports' {
  import type { App } from 'vue'

  export function defineNuxtPlugin(plugin: (nuxtApp: { vueApp: App }) => void): unknown
  export function useRuntimeConfig(): { app: { baseURL: string } }

  /** h3's event, opaque here: the routes only hand it to h3's helpers. */
  export interface H3Event {
    readonly __h3Event: unique symbol
  }
  export function defineEventHandler(handler: (event: H3Event) => Promise<Response>): unknown
  export function toWebRequest(event: H3Event): Request
  export function getRequestURL(event: H3Event): URL
  export function setResponseHeader(event: H3Event, name: string, value: string): void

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
