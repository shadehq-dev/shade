import type { ServiceContext } from '@shadecms/core'
import type { Via } from '@shadecms/schema'
import type { Runtime } from '../runtime'

/** ServiceContext without an actor; auth middleware fills `actor`. Storage, deploy and hooks resolve lazily. */
export function baseContext(runtime: Runtime, via: Via): ServiceContext {
  return {
    db: runtime.db,
    actor: null,
    via,
    get storage() {
      return runtime.storage
    },
    get deploy() {
      return runtime.deploy
    },
    hooks: runtime.hooks
  }
}
