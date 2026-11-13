import { isFeatureOn } from './features.ts'
import { createRegistry, type Registry } from './registry.ts'
import type { ServiceContext } from './context.ts'

/*
 * Core events (decision 0004): a lower part says what happened, the parts above it that care listen, so the lower
 * part never imports them (entries publishes an entry; redirects follows the public paths). Unlike plugin hooks
 * (`ctx.hooks`) they always run, in the order the listeners registered, awaited, after the change committed; a
 * listener's error reaches the caller, as a direct call would, unless the caller hands it to `onError`: then every
 * listener still runs, and a change that committed is not answered with an error.
 *
 * `CoreEvents` is empty here: the part that sends an event declares it (module augmentation in its
 * `server/events.ts`), with the payload listeners get.
 */

// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by module augmentation
export interface CoreEvents {}

export type CoreEventName = keyof CoreEvents
export type CoreEventListener<K extends CoreEventName> = (ctx: ServiceContext, payload: CoreEvents[K]) => void | Promise<void>

/** Each event's listeners by their key, so a module evaluated again replaces its listener instead of adding one. */
const listeners = new Map<CoreEventName, Registry<CoreEventListener<CoreEventName>>>()

/**
 * Listens to a core event, from the module that cares (at load, like a registry), under `key` (`paths.moves`): the
 * same key again replaces the listener (review kernel 11). A listener of a core feature names it (`feature`): it skips
 * while an admin has that feature switched off (decision 0004 point 20.5).
 */
export function onCoreEvent<K extends CoreEventName>(name: K, key: string, listener: CoreEventListener<K>, options: { feature?: string } = {}): void {
  if (!listeners.has(name)) listeners.set(name, createRegistry(`listener of ${name}`))
  const { feature } = options
  const run: CoreEventListener<K> = feature ? (ctx, payload) => (isFeatureOn(feature) ? listener(ctx, payload) : undefined) : listener
  listeners.get(name)!.register(key, run as CoreEventListener<CoreEventName>)
}

/**
 * Sends a core event to every listener, one after another. With `onError`, a listener's error goes there and the
 * next listener runs; without it, the error reaches the caller.
 */
export async function emitCoreEvent<K extends CoreEventName>(ctx: ServiceContext, name: K, payload: CoreEvents[K], onError?: (error: unknown) => Promise<void>): Promise<void> {
  for (const listener of listeners.get(name)?.values() ?? []) {
    if (!onError) {
      await listener(ctx, payload)
      continue
    }
    try {
      await listener(ctx, payload)
    } catch (error) {
      await onError(error)
    }
  }
}
