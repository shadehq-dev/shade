import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { applyRevocationList, loadImageRevocations, revocationsOf, revocationStateOf, verifyRevocationList, type RevocationList, type RevocationState } from '../../../../kernel/modules/catalogue-index.ts'
import type { ReleaseKey } from '../../../../kernel/modules/release-keys.ts'
import { moduleRevocations } from './revocations.sql.ts'
import { db } from './data.ts'

/*
 * The revocations in force (decision 0019 points 6.4 and 6.5, batch RS6b): every signed revocation list applied —
 * the image's `revocations.json` at start, a fetched one when the instance uses the catalogue (RS6e) — stored in
 * `module_revocations`, adds only, so a fetched list survives a restart. The formats, the signature checks and the
 * only-adds rules are the kernel's (`kernel/modules/catalogue-index.ts`); this file stores and reads them.
 */

/** The stored revocations as a state: every row of `module_revocations`. No permission check: start-up and install read it. */
export async function storedRevocationState(ctx: DataContext): Promise<RevocationState> {
  return revocationStateOf(await db(ctx).select({ kind: moduleRevocations.kind, value: moduleRevocations.value, keyId: moduleRevocations.keyId, sequence: moduleRevocations.sequence }).from(moduleRevocations))
}

/** The stored revocations as `trustOf` and the checks read them. */
export async function currentRevocations(ctx: DataContext): Promise<{ keys: string[], packages: string[] }> {
  return revocationsOf(await storedRevocationState(ctx))
}

/**
 * Applies a verified list: stores its new entries (adds only, an entry already stored is left as it is) and returns
 * the new state. No permission check: start-up and the catalogue's fetch (RS6e) call it. A refused list throws and
 * changes nothing.
 */
export async function applyRevocationListToDb(ctx: DataContext, state: RevocationState, list: RevocationList, releaseKeys: readonly ReleaseKey[]): Promise<RevocationState> {
  const applied = applyRevocationList(state, list, releaseKeys)
  for (const entry of applied.added) {
    await db(ctx).insert(moduleRevocations).values({ kind: entry.kind, value: entry.value, keyId: entry.keyId, sequence: entry.sequence }).onConflictDoNothing()
  }
  return applied.state
}

/**
 * A fetched list (the catalogue's, from RS6e): verified against the image's release keys, applied to the stored
 * state and stored (adds only). A refused list throws and changes nothing. No permission check: the catalogue's fetch.
 */
export async function applyFetchedRevocationList(ctx: DataContext, json: unknown, releaseKeys: readonly ReleaseKey[]): Promise<RevocationState> {
  const list = verifyRevocationList(json, releaseKeys)
  return applyRevocationListToDb(ctx, await storedRevocationState(ctx), list, releaseKeys)
}

/**
 * The revocations at start: the stored ones, then the image's `revocations.json` (read and verified against the
 * image's release keys by `loadImageRevocations`, applied so a fresh instance knows the image's revocations before
 * any fetch). No permission check: start-up.
 */
export async function revocationsAtStart(ctx: DataContext, releaseKeys: readonly ReleaseKey[]): Promise<RevocationState> {
  const state = await storedRevocationState(ctx)
  const image = loadImageRevocations(releaseKeys)
  if (!image) return state
  return applyRevocationListToDb(ctx, state, image, releaseKeys)
}
