/*
 * The helpers for an address an admin enters for a call out (a build hook, a webhook), browser-safe: a mask for showing
 * it (the rest usually holds a secret token), the redirect's target and the sentence a webhook's redirect gives.
 * `postWebhook` (`kernel/post-webhook.ts`) calls the address and the admin's forms show it by these. The build hook's
 * own rule and sentence are content delivery's (`modules/delivery/content-delivery/shared/build-hooks.ts`).
 */

/**
 * The address as the admin shows it: its origin and a mask (`https://host/••••••••`), because the rest usually
 * holds a secret token. Sending this value back keeps the stored URL.
 */
export function maskWebhook(url: string | null): string | null {
  if (!url) return null
  try {
    return `${new URL(url).origin}/••••••••`
  } catch {
    return '••••••••'
  }
}

/** Whether an address sent back is the mask `maskWebhook` showed: then the stored URL stays. */
export function isMaskedWebhook(url: unknown): boolean {
  return typeof url === 'string' && url.endsWith('••••••••')
}

/**
 * The scheme and host a redirect sends a build hook or webhook to: its `Location`, resolved against the hook's own
 * address when it is relative. Null when there is none, it can't be read, or it is not http(s). Never its path or
 * query: such an address often holds a secret token, and so may the one it moved to.
 */
export function redirectTarget(location: string | null | undefined, hook: string | URL): string | null {
  if (!location?.trim()) return null
  try {
    const url = new URL(location.trim(), hook)
    return url.protocol === 'https:' || url.protocol === 'http:' ? `${url.protocol}//${url.host}` : null
  } catch {
    return null
  }
}

/**
 * The same for an address on the Webhooks screen (decision 0013 point 16): its delivery failed with a redirect, never
 * followed. The admin shows it in Dutch too (`serverMessage`).
 */
export function webhookRedirectMessage(location: string | null | undefined, address: string | URL): string {
  const target = redirectTarget(location, address)
  return target
    ? `The webhook answered with a redirect to ${target}. Update the webhook address to the new one.`
    : 'The webhook answered with a redirect. Update the webhook address to the new one.'
}
