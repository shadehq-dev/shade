// The hooks this part fires (decision 0004: the part that fires a hook declares it on the kernel's `HookPayloads`):
// each an alias of one of its events until 0.1.0 (decision 0051 point 5). Loaded by its service and by
// `exports/manifest-parts.ts`.
import { registerHookAlias } from '../../events/server/index.ts'
import type { AddressMove } from './moves.ts'

declare module '../../../kernel/hooks' {
  interface HookPayloads {
    /**
     * Entries with an address are not where they were (decision 0013), after a publish: each move, by entry and
     * language (`from` null: an address for the first time), and every path that is an address now. The website
     * plugin's redirects follow them. A durable subscription to `paths.addresses.moved`, as the plugin (decision 0051),
     * at most `MOVES_PER_EVENT` moves at a time.
     */
    onAddressesMoved: { moves: AddressMove[], live: string[] }
  }
}

registerHookAlias('onAddressesMoved', 'paths.addresses.moved', event => event.data as { moves: AddressMove[], live: string[] })
