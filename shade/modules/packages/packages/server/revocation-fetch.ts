import type { ServiceContext } from '../../../../kernel/context.ts'
import { log } from '../../../../kernel/log.ts'
import type { BackgroundSchedule } from '../../../../kernel/modules/loader.ts'
import type { OutboundSeams } from '../../../../kernel/outbound.ts'
import { catalogueSourceOf, fetchRevocationList } from './catalogue-fetch.ts'
import { applyFetchedRevocationList } from './revocations.ts'

/*
 * The daily revocation fetch (decision 0019 points 6.4 and 6.5, batch RS6e): when the instance uses the catalogue
 * (`SHADE_MODULE_CATALOGUE` names an address or a mirror folder), the worker fetches the signed revocation list
 * (`revocations.json`, a fixed path through the outbound guard) once a day, verifies it against the image's release
 * keys and applies it to the stored state (adds only, so a fetched list survives a restart — `revocations.ts`). A
 * failed fetch changes nothing and is logged; an older list is refused by the same adds-only rule and changes
 * nothing. Without a catalogue source the schedule is not registered at all: a mirror or `shade module install`
 * works offline, and the image's list at start (`revocationsAtStart`) is all the instance has.
 */

/** What the API passes from its configuration. */
export interface RevocationFetchConfig {
  /** `SHADE_MODULE_CATALOGUE`: the catalogue's address or folder (the mirror), or null when it isn't set. */
  catalogue: string | null
}

/** How often the revocation list is fetched: once a day. */
export const REVOCATION_FETCH_INTERVAL_MS = 24 * 60 * 60 * 1000

/**
 * The daily revocation fetch as a core schedule for the worker, or none when no catalogue is configured. The
 * worker adds it to the schedules it runs (`apps/api/src/bootstrap/worker.ts`, beside the backups', which also
 * take the config).
 */
export function revocationFetchSchedule(config: RevocationFetchConfig, options: { seams?: OutboundSeams } = {}): BackgroundSchedule[] {
  const source = catalogueSourceOf(config.catalogue)
  if (!source) return []
  return [{
    name: 'packages.revocation-fetch',
    feature: 'packages',
    intervalMs: REVOCATION_FETCH_INTERVAL_MS,
    run: async (ctx: ServiceContext): Promise<void> => {
      try {
        const before = await applyFetchedRevocationList(ctx, await fetchRevocationList(source, options.seams), ctx.releaseKeys ?? [])
        log.info('fetched the catalogue\'s revocation list', { source: source.kind === 'address' ? source.url.origin : source.dir, keys: before.keys.size, packages: before.packages.size })
      } catch (error) {
        // A failed fetch (or a refused list) changes nothing; the stored revocations stay.
        log.warn('the catalogue\'s revocation list was not fetched or was refused; nothing changed', { error })
      }
    }
  }]
}
