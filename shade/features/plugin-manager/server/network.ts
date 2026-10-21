import type { ServiceContext } from '../../../kernel/context'

/*
 * Outgoing requests of trusted plugins (decision 0008 point 3): only to the hosts the `network` capability declares,
 * over https, never to a private address. Untrusted plugins keep the sandbox's gate.
 *
 * Scaffold (plugin platform, Phase 3): the signature only. Not in the SDK until built.
 */

/** `fetch` for the plugin core made `ctx` for, refusing (FORBIDDEN) what its `network` capability doesn't allow. */
export async function pluginFetch(ctx: ServiceContext, url: string | URL, init?: RequestInit): Promise<Response> {
  void [ctx, url, init]
  // TODO(Dimitri): §4.9 network rules (plugin platform design §4.9: https only; host in `hosts` or a `fromSettings`
  // setting's host; no private address via `kernel/internal-networks.ts`; 10 s timeout, redirects manual; a refusal is
  // FORBIDDEN, counted per plugin).
  throw new Error('Not built yet: pluginFetch')
}
