import { describe, expectTypeOf, it } from 'vitest'
import { definePlugin, type AddressMove, type EventPayload, type PluginEventHandlers } from '../server.ts'

/*
 * Typed event data (decision 0051): a handler in `on` gets its catalog event's data typed (`EventPayloads`), without a
 * cast; an event the catalog's types don't name reads as `unknown`. Types only: `pnpm typecheck` holds these.
 */

describe('the data an `on` handler gets', () => {
  it('is the event\'s full view for a catalog event, and unknown for any other', () => {
    expectTypeOf<EventPayload<'paths.addresses.moved'>>().toEqualTypeOf<{ moves: AddressMove[], live: string[] }>()
    expectTypeOf<EventPayload<'plugins.plugin.settings-changed'>>().toEqualTypeOf<{ plugin: string, changed: string[] }>()
    expectTypeOf<EventPayload<'tickets.ticket.sold'>>().toBeUnknown()

    const on: PluginEventHandlers = {
      'paths.addresses.moved': async (_ctx, event) => {
        expectTypeOf(event.data.moves).toEqualTypeOf<AddressMove[]>()
        expectTypeOf(event.data.live).toEqualTypeOf<string[]>()
      },
      'entries.entry.published': {
        handler: async (_ctx, event) => {
          expectTypeOf(event.data.collection).toBeString()
          expectTypeOf(event.data.entry?.id).toEqualTypeOf<string | undefined>()
        },
        delivery: 'durable'
      },
      'plugins.plugin.switched': {
        handler: (_ctx, event) => {
          expectTypeOf(event.data.enabled).toBeBoolean()
        },
        delivery: 'immediate',
        repair: 'reads the switches again'
      },
      'tickets.ticket.sold': async (_ctx, event) => {
        expectTypeOf(event.data).toBeUnknown()
      },
      // @ts-expect-error -- a settings change has no `enabled`
      'plugins.plugin.settings-changed': async (_ctx, event) => void event.data.enabled
    }
    definePlugin({ name: 'typed', version: '1.0.0', description: 'Hears typed events', capabilities: { subscribe: {} }, on })
  })
})
