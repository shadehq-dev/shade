/**
 * A core feature's manifest (decision 0003, point 20.4): what it needs of other parts and which tables it owns. Each
 * feature declares it in `feature.ts` at the root of its folder (`export default defineFeature({ … })`), apart from
 * the plugin manifest part in `server/manifest.ts`. Pure data: the architecture test reads the file statically
 * (`scripts/architecture/features.ts`), it never imports it.
 */
export interface FeatureManifest {
  /**
   * The parts whose front doors it imports, by folder name (`team`, `fields`). The kernel is not listed: every part
   * may use it. Checked against the code in both directions.
   */
  needs: readonly string[]
  /** The tables its `*.sql.ts` files declare (and the ones `TABLE_OWNERS` gives it), by exported name. */
  tables: readonly string[]
  /**
   * The tables of `tables` that another part's `*.sql.ts` may hold a foreign key to. A front door exports no other
   * table of the part (`shade/exports/tables-all.ts` gathers them all).
   */
  referenceable?: readonly string[]
  /**
   * Its tables opened to another owner (decision 0019 point 8.2): every table is its module's alone under row-level
   * security (`kernel/upgrades/row-security.ts`), and an entry here lets `to` (a module's name or `kernel`) use one of
   * `tables` with `verbs`, for the reason `why`. Each is a sanctioned cross-owner access, reviewed with the row-level
   * decision table's snapshot.
   */
  policies?: readonly TablePolicy[]
  /**
   * Its tables left open to every owner for reading, each with the reason (decision 0019 point 8.2): row-level security
   * stays on, their select policy passes every statement and their writes stay the part's own, so the part's own
   * services check owner and tenant on what they read. Only where a
   * measurement showed the policy's cost; the architecture test keeps the list from growing.
   */
  unguarded?: readonly { table: string, why: string }[]
}

/** What a statement may do to a table's rows, as row-level security names it. */
export type RowVerb = 'select' | 'insert' | 'update' | 'delete'

/** One table of a part opened to another owner. */
export interface TablePolicy {
  /** The table, by its exported name, one of the part's `tables`. */
  table: string
  /** The owner it is opened to: a module's name or `kernel`. */
  to: string
  verbs: readonly RowVerb[]
  /** Why that owner needs it. */
  why: string
}

export const defineFeature = (feature: FeatureManifest): FeatureManifest => feature
