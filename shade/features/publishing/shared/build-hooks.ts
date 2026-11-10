/*
 * The one rule for a frontend's build hook (decision 0017), browser-safe: the admin's form, the input schema that saves
 * it and `postWebhook` (`kernel/post-webhook.ts`) that calls it all go by it, so they never disagree. A build hook is an
 * https address, strictly: no plain http, not even the site runner's `/rebuild` (the runner is the website plugin's
 * build hook, a setting of the plugin called through `pluginFetch`, never a frontend). Whether an address is inside
 * the server's own network is only known when it is called: `postWebhook` refuses every such address.
 */

import { redirectTarget } from '../../../kernel/webhook-addresses.ts'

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
 * What a failed build says when the build hook answered with a redirect (3xx), which is never followed: where it
 * points (scheme and host, `redirectTarget`) and what to do. The admin shows it in Dutch too (`serverMessage`).
 */
export function buildHookRedirectMessage(location: string | null | undefined, hook: string | URL): string {
  const target = redirectTarget(location, hook)
  return target
    ? `The build hook answered with a redirect to ${target}. Update the build hook address to the new one.`
    : 'The build hook answered with a redirect. Update the build hook address to the new one.'
}
