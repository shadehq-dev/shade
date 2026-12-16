/*
 * The entity declaration (RS5): one declaration a module makes for a thing it keeps rows of, and the generators
 * build its tables (now), and later its service, routes, permissions, events, export and admin views, from. A
 * collection is an entity with `behaviour: 'content'` (drafts, versions, languages, publishing); a plain row is a
 * `record` (id, created/updated, who made it). The declaration names only its own module's tables: `refersTo` may
 * name an entity of the same module, or a table the kernel or core owns (`validateEntities` holds it to that).
 *
 * The kernel names no module, so this file imports nothing outside the kernel: the fields are SHADE's field kinds
 * (`shade/fields/<kind>/`, typed where they are declared); `EntityField` is the shape every field kind has.
 */

/** The kind of personal data a field holds (RS5g's personal-data index keys on it). */
export type PersonalDataKind = 'address' | 'name' | 'phone' | 'free text'

/**
 * A field of an entity declaration: one of SHADE's field kinds (`shade/fields/<kind>/`, a Zod schema with its
 * column plan, admin component and references) with the two entity-level options. A field kind's own options
 * (`options`, `to`, nested `fields`, …) pass through as they are.
 */
export interface EntityField {
  /** Prop/field key, camelCase. In an entity it also names the column (snake_case). */
  name: string
  /** The field kind: `text`, `relation`, `repeater`, … (`FIELD_KINDS`). */
  kind: string
  label: string
  /**
   * The entity this field refers to: its plan adds a `<name>_id` column with a foreign key to that entity's main
   * table. Names an entity of the same module, or a kernel/core table (`accounts`, `team_members`).
   */
  refersTo?: string
  /** The kind of personal data this field holds (RS5g): indexed as a keyed hash, never in clear. */
  personal?: PersonalDataKind
}

/** How the entity behaves: `content` (today's collection) or `record` (a plain row). */
export type EntityBehaviour = 'record' | 'content'

/** A composite index beyond per-field `index`/`unique` (the collection's `indexes`, generalised). */
export interface EntityIndex {
  fields: readonly string[]
  unique?: boolean
  /** A partial index: only the rows whose fields hold these values (top-level scalar fields). */
  where?: { readonly [name: string]: string | number | boolean | undefined }
}

/**
 * What a module declares for one entity. `name` is kebab-case and names the main table (snake_case of it);
 * `module` is the declaring module, and the only module whose tables the entity's plan names.
 */
export interface EntityDeclaration<F extends readonly EntityField[] = readonly EntityField[]> {
  /** kebab-case, unique per module, stable (it names the table). */
  name: string
  /** The module that owns the entity and its tables. */
  module: string
  label: { singular: string, plural: string }
  behaviour: EntityBehaviour
  fields: F
  /** Composite indexes beyond per-field `index`/`unique`. */
  indexes?: readonly EntityIndex[]
  /** Row conditions (RS2b's `conditionOf`) the generated service applies to every query it makes. */
  conditions?: readonly string[]
}

/** Identity helper: a declaration is plain data, kept as it is written (literal names stay literal). */
export function defineEntity<const D extends EntityDeclaration>(declaration: D): D {
  return declaration
}
