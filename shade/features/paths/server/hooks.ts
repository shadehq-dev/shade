// The hooks this part fires (decision 0004: the part that fires a hook declares it on the kernel's
// `HookPayloads`). Types only; loaded by its service and by `exports/manifest-parts.ts`.
import type { AddressMove } from './moves.ts'

declare module '../../../kernel/hooks' {
  interface HookPayloads {
    /**
     * Entries with an address are not where they were (decision 0013), after a publish: each move, by entry and
     * language (`from` null: an address for the first time), and every path that is an address now. The website
     * plugin's redirects follow them.
     */
    onAddressesMoved: { moves: AddressMove[], live: string[] }
  }
}
