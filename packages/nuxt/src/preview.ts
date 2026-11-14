import { previewHeaders } from '@shadestack/client/preview'

/*
 * The preview route of a Nuxt site (decision 0017), with the contract SHADE's own site keeps
 * (`@shadestack/client/preview`): the module's server plugin (`runtime/server/preview-policy.ts`, with
 * `preview-policy.ts`) gives the preview page its headers and policy, and `shadePreviewHeaders(event)` the server route
 * that reads the draft.
 */

/** What `shadePreviewHeaders` uses of h3's event: the response it sets the headers on. */
export interface PreviewResponseEvent {
  node: { res: { setHeader: (name: string, value: string) => unknown } }
}

/**
 * The preview's server route sends its JSON with the preview's headers (never cached, indexed or sent on as a
 * referrer): call it first thing in the route that reads the draft (`readPreview`).
 */
export function shadePreviewHeaders(event: PreviewResponseEvent): void {
  for (const [name, value] of Object.entries(previewHeaders())) event.node.res.setHeader(name, value)
}
