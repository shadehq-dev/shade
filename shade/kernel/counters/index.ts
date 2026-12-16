/*
 * The counters' front door (RS5h, amending decision 0004 point 15.6): the `counters` table and the registry of the
 * counter kinds are the kernel's; the limits' screens stay in `operations` (features/limits).
 */
export {
  bumpCounter,
  COUNTERS_RECONCILE_SCHEDULE,
  counterKindNames,
  readCounter,
  reconcileCounters,
  registerCounterKind,
  sumOfKind,
  USAGE_OWNER,
  type CounterDrift,
  type CounterRecount
} from './counters.ts'
