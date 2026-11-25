/**
 * A core feature's manifest (decision 0004, point 20.4): what it needs of other parts and which tables it owns. Each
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
   * The feature can be switched off for an instance (point 5, `kernel/features.ts`): an admin does it on the Settings
   * screen; its tables and rows stay. Only the features the decision names are optional.
   */
  optional?: true
}

export const defineFeature = (feature: FeatureManifest): FeatureManifest => feature
