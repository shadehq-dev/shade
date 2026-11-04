/*
 * The one rule for a frontend's build hook (decision 0017), browser-safe: the admin's form, the input schema that saves
 * it and `postWebhook` (`kernel/post-webhook.ts`) that calls it all go by it, so they never disagree. A build hook is an
 * https address, strictly: no plain http, not even the site runner's `/rebuild` (the runner is the website plugin's
 * build hook, a setting of the plugin called through `pluginFetch`, never a frontend). Whether an address is inside
 * the server's own network is only known when it is called: `postWebhook` refuses every such address.
 */

/**
 * Why `address` can't be a build hook, or null when it can: `address` when it is no address (or holds a user name or
 * password), `https` when it is not https.
 */
export function buildHookProblem(address: string): 'address' | 'https' | null {
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    return 'address'
  }
  if (url.username || url.password) return 'address'
  return url.protocol === 'https:' ? null : 'https'
}

/**
 * The build hook as the admin shows it: its origin and a mask (`https://host/••••••••`), because the rest usually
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

/** Whether a webhook sent back is the mask `maskWebhook` showed: then the stored URL stays. */
export function isMaskedWebhook(url: unknown): boolean {
  return typeof url === 'string' && url.endsWith('••••••••')
}

/**
 * The scheme and host a redirect sends a build hook to: its `Location`, resolved against the hook's own address when
 * it is relative. Null when there is none, it can't be read, or it is not http(s). Never its path or query: a build
 * hook's address often holds a secret token, and so may the one it moved to.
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
 * What a failed build says when the build hook answered with a redirect (3xx), which is never followed: where it
 * points (scheme and host, `redirectTarget`) and what to do. The admin shows it in Dutch too (`serverMessage`).
 */
export function buildHookRedirectMessage(location: string | null | undefined, hook: string | URL): string {
  const target = redirectTarget(location, hook)
  return target
    ? `The build hook answered with a redirect to ${target}. Update the build hook address to the new one.`
    : 'The build hook answered with a redirect. Update the build hook address to the new one.'
}

/**
 * The same for an address on the Webhooks screen (decision 0010 point 20): its delivery failed with a redirect, never
 * followed. The admin shows it in Dutch too (`serverMessage`).
 */
export function webhookRedirectMessage(location: string | null | undefined, address: string | URL): string {
  const target = redirectTarget(location, address)
  return target
    ? `The webhook answered with a redirect to ${target}. Update the webhook address to the new one.`
    : 'The webhook answered with a redirect. Update the webhook address to the new one.'
}
