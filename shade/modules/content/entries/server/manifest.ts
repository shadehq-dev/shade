import { getTableName, isTable, type Table } from 'drizzle-orm'
import { namespaceProblem, repeatProblems } from '../../../../kernel/modules/names.ts'
import { sharedUseProblems } from '../../../../kernel/modules/requires.ts'
import { registerManifestPart } from '../../../../kernel/modules/manifest-parts.ts'
import { isList, isPlainObject } from '../../../../kernel/modules/account-roles.ts'
import type { CollectionConfig, FieldDescriptor } from '../shared/index.ts'
import { contentModelProblems, registerContentModel } from './content-model.ts'
import { registerCollectionTables, unregisterCollectionTables } from './model.ts'
import { registerPublishCheck, registerPublishPrecheck, unregisterPublishChecks, unregisterPublishPrechecks, type PublishCheck, type PublishPrecheck } from './publish-checks.ts'
import { hasFieldCheck, registerFieldCheck, unregisterFieldChecks, type FieldChecks } from './field-checks.ts'
import { registerSaveCheck, unregisterSaveChecks, type SaveCheck } from './save-checks.ts'
import { registerModuleKeptVersions, unregisterModuleKeptVersions, type KeptVersionsPart } from './waiting.ts'

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /**
     * Content types the module adds (e.g. products for commerce). Slugs must start with `<name>-`. They get
     * generated tables, versions, permissions and admin screens like any collection; transactional records
     * (orders, submissions) belong in `db.tables` instead. Their tables are `db.collectionTables`.
     */
    collections?: CollectionConfig[]
    /**
     * Checks before an entry of one of the module's collections is published, by collection slug: rules across
     * entries (the shop: a SKU belongs to one product). Issues refuse the publish with VALIDATION.
     */
    publishChecks?: Record<string, PublishCheck>
    /**
     * Slow work a publish check of the same collection needs, by collection slug (decision 0012: the website's
     * accessibility check in a worker thread), run before the publish's transaction on the version being published, so
     * it holds no connection or row lock while it runs. What it gives reaches the module's publish checks as
     * `entry.prechecked`; they decide in the transaction, and core refuses with CONFLICT when the entry was saved
     * meanwhile and the publish named no version.
     */
    publishPrechecks?: Record<string, PublishPrecheck>
    /**
     * Checks before an entry of one of the module's collections is saved (created, saved, restored), by collection slug,
     * in the save's transaction (decision 0012): rules the fields can't say (the website's reserved addresses, one item
     * template per collection), and tidying what belongs to the entry (its local styles of nodes that are gone). Issues
     * refuse the save with VALIDATION.
     */
    saveChecks?: Record<string, SaveCheck>
    /**
     * The checks of json fields (decision 0008), by name: a json field names one as `<module>:<name>` (`check`), in any
     * collection. Each `{ check(value, context, stored), empty() }` decides the field's value at every save and publish
     * and gives back the value to store; its issues refuse it. A field whose check is gone, or whose module is off,
     * can't be saved. An optional `changes(before, after, { locale })` describes what changed between two values, for
     * the version history and AI changes.
     */
    fieldChecks?: FieldChecks
    /**
     * The versions the module waits to publish (E4 point 2; experimental): `versions(db, collection, entryId?)` gives a
     * select of one column, the version ids as lowercase text, and `tables` names the module's own tables it reads (row-
     * level security opens these to content for select, since the purge runs the query inside its DELETE). The versions' retention leaves them, however old, and
     * `versionsAwaitingPublish` names them. Keep a version only while it is the latest: read it with
     * `lockLatestVersion` in the transaction that keeps it (decision 0008 point 18). Trusted modules only.
     */
    keptVersions?: KeptVersionsPart
  }
}

/** The collections whose tables and checks were registered through modules, so a new load can forget them. */
let tables: string[] = []
let checked: string[] = []
let saveChecked: string[] = []
let prechecked: string[] = []
let fieldChecked: string[] = []
let kept: string[] = []

registerManifestPart({
  key: 'collections',
  validate: (plugin, problems) => {
    for (const collection of plugin.collections ?? []) {
      const problem = namespaceProblem(plugin.name, 'collection', collection.slug, 'dash')
      if (problem) problems.push(problem)
      if (!plugin.db?.collectionTables?.[collection.slug]) problems.push(`collection "${collection.slug}" has no tables: run shade-module collections and its db:generate, and declare db.collectionTables`)
    }
    problems.push(...repeatProblems('collection', (plugin.collections ?? []).map(collection => collection.slug)))
    // An item template (decision 0012) and the visual editor build the entry from a value the module itself decides: a
    // top-level json field whose check is one of the module's own.
    for (const collection of plugin.collections ?? []) {
      if (!collection.templates && collection.admin?.editor !== 'visual') continue
      const owned = (isList(collection.fields) ? collection.fields : []).some(field => field.kind === 'json' && field.check.startsWith(`${plugin.name}:`) && Object.hasOwn(plugin.fieldChecks ?? {}, field.check.slice(plugin.name.length + 1)))
      if (owned) continue
      if (collection.templates) problems.push(`collection "${collection.slug}": templates need a json field checked by one of the module's own fieldChecks`)
      if (collection.admin?.editor === 'visual') problems.push(`collection "${collection.slug}": the visual editor needs a json field checked by one of the module's own fieldChecks`)
    }
    // What it shares with the modules that require it (decision 0012): its own collections only.
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    const shared = plugin.shares?.collections
    for (const slug of Array.isArray(shared) ? shared : []) {
      if (typeof slug === 'string' && !own.has(slug)) problems.push(`shares.collections: "${slug}" is not one of the module's own collections`)
    }
    // Tables only for the module's own collections: registering another's would throw halfway through a load.
    for (const slug of Object.keys(plugin.db?.collectionTables ?? {})) {
      const problem = namespaceProblem(plugin.name, 'collection table', slug, 'dash')
      if (problem) problems.push(problem)
    }
  },
  // The content model as a whole: built-in and modules' collections that refer to each other. And a
  // module's own actor (decision 0011) may be granted core's collections, its own and those shared by a module it
  // requires (decision 0012), never any other module's.
  validateAll: (plugins, problems) => {
    problems.push(...contentModelProblems(plugins))
    problems.push(...sharedUseProblems(plugins).map(entry => entry.problem))
  },
  reset: () => {
    unregisterCollectionTables(tables)
    tables = []
  },
  register: (plugin) => {
    if (!plugin.db?.collectionTables) return
    registerCollectionTables(plugin.db.collectionTables)
    tables.push(...Object.keys(plugin.db.collectionTables))
  },
  // Registered once every module's tables are: the collections and their permissions.
  finish: plugins => registerContentModel(plugins)
})

registerManifestPart({
  key: 'publishChecks',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const collection of Object.keys(plugin.publishChecks ?? {})) {
      if (!own.has(collection)) problems.push(`publish check on "${collection}" must be on one of the module's own collections`)
    }
  },
  reset: () => {
    for (const collection of checked) unregisterPublishChecks(collection)
    checked = []
  },
  register: (plugin) => {
    for (const [collection, check] of Object.entries(plugin.publishChecks ?? {})) {
      registerPublishCheck(collection, check, plugin.name)
      checked.push(collection)
    }
  }
})

registerManifestPart({
  key: 'publishPrechecks',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const [collection, precheck] of Object.entries(plugin.publishPrechecks ?? {})) {
      if (!own.has(collection)) problems.push(`publish precheck on "${collection}" must be on one of the module's own collections`)
      if (typeof precheck !== 'function') problems.push(`publish precheck on "${collection}" must be a function (entry, ctx)`)
    }
  },
  reset: () => {
    for (const collection of prechecked) unregisterPublishPrechecks(collection)
    prechecked = []
  },
  register: (plugin) => {
    for (const [collection, precheck] of Object.entries(plugin.publishPrechecks ?? {})) {
      registerPublishPrecheck(collection, precheck, plugin.name)
      prechecked.push(collection)
    }
  }
})

registerManifestPart({
  key: 'saveChecks',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const [collection, check] of Object.entries(plugin.saveChecks ?? {})) {
      if (!own.has(collection)) problems.push(`save check on "${collection}" must be on one of the module's own collections`)
      if (typeof check !== 'function') problems.push(`save check on "${collection}" must be a function (tx, entry, ctx)`)
    }
  },
  reset: () => {
    for (const collection of saveChecked) unregisterSaveChecks(collection)
    saveChecked = []
  },
  register: (plugin) => {
    for (const [collection, check] of Object.entries(plugin.saveChecks ?? {})) {
      registerSaveCheck(collection, check, plugin.name)
      saveChecked.push(collection)
    }
  }
})

registerManifestPart({
  key: 'fieldChecks',
  validate: (plugin, problems) => {
    for (const [name, check] of Object.entries(plugin.fieldChecks ?? {})) {
      if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) problems.push(`field check "${name}" must have a camelCase name`)
      if (typeof check?.check !== 'function' || typeof check?.empty !== 'function') problems.push(`field check "${name}" must be { check(value, context, stored), empty() }`)
      else if (check.changes !== undefined && typeof check.changes !== 'function') problems.push(`field check "${name}": changes must be a function (before, after, { locale })`)
    }
  },
  // A json field of the module's own collections that names one of its own checks names one it has: a typo fails the
  // load, not every save. Another module's check is looked up at each save (deny by default when it is missing).
  validateAll: (plugins, problems) => {
    for (const plugin of plugins) {
      const visit = (fields: readonly FieldDescriptor[], where: string) => {
        for (const field of fields) {
          if (field.kind === 'json' && field.check.startsWith(`${plugin.name}:`) && !Object.hasOwn(plugin.fieldChecks ?? {}, field.check.slice(plugin.name.length + 1))) {
            problems.push(`${plugin.name}: ${where}, field "${field.name}" names the check "${field.check}", which its fieldChecks don't have`)
          }
          if (field.kind === 'group' || field.kind === 'repeater') visit(field.fields, where)
        }
      }
      for (const collection of plugin.collections ?? []) visit(collection.fields, `collection "${collection.slug}"`)
    }
  },
  conflicts: plugin => Object.keys(plugin.fieldChecks ?? {}).map(name => `${plugin.name}:${name}`).filter(name => hasFieldCheck(name) && !fieldChecked.includes(name)).map(name => `field check "${name}" is already registered`),
  reset: () => {
    unregisterFieldChecks(fieldChecked)
    fieldChecked = []
  },
  register: (plugin) => {
    for (const [name, check] of Object.entries(plugin.fieldChecks ?? {})) {
      registerFieldCheck(plugin.name, name, check)
      fieldChecked.push(`${plugin.name}:${name}`)
    }
  }
})

registerManifestPart({
  key: 'keptVersions',
  validate: (plugin, problems) => {
    const kept: unknown = plugin.keptVersions
    if (kept === undefined) return
    if (!isPlainObject(kept) || typeof kept.versions !== 'function') problems.push('keptVersions must be { tables, versions }, versions a function (db, collection, entryId?)')
    else if (!Array.isArray(kept.tables) || !kept.tables.every(isTable)) problems.push('keptVersions.tables must be a list of the module\'s own tables')
    else {
      const own = new Set(Object.values(plugin.db?.tables ?? {}).filter(isTable))
      for (const table of kept.tables as Table[]) if (!own.has(table)) problems.push(`keptVersions.tables names ${getTableName(table)}, which is not one of the module's db.tables`)
    }
  },
  reset: () => {
    unregisterModuleKeptVersions(kept)
    kept = []
  },
  register: (plugin) => {
    if (!plugin.keptVersions) return
    registerModuleKeptVersions(plugin.name, plugin.keptVersions.versions)
    kept.push(plugin.name)
  }
  // An untrusted module with this part is refused: it needs no capability an untrusted module may have.
})
