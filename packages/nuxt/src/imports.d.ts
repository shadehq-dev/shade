/**
 * What the island route (`runtime/island-route.ts`) uses of Nitro's `#imports` (h3's handlers), which only exists in
 * a Nuxt app's server build: typed here so the package checks on its own.
 */
declare module '#imports' {
  /** h3's event, opaque here: the route only hands it to `toWebRequest`. */
  export interface H3Event {
    readonly __h3Event: unique symbol
  }
  export function defineEventHandler(handler: (event: H3Event) => Promise<Response>): unknown
  export function toWebRequest(event: H3Event): Request
}
