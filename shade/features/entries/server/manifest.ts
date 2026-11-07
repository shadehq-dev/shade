import { namespaceProblem, repeatProblems } from '../../../kernel/plugins/names'
import { sharedUseProblems } from '../../../kernel/plugins/requires'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts'
import type { CollectionConfig, FieldDescriptor } from '../shared'
import { contentModelProblems, registerContentModel } from './content-model'
import { registerCollectionTables, unregisterCollectionTables } from './model'
import { registerPublishCheck, registerPublishPrecheck, unregisterPublishChecks, unregisterPublishPrechecks, type PublishCheck, type PublishPrecheck } from './publish-checks'
import { hasFieldCheck, registerFieldCheck, unregisterFieldChecks, type FieldChecks } from './field-checks'
import { registerSaveCheck, unregisterSaveChecks, type SaveCheck } from './save-checks'
import { registerTreeComponents, registerTreeEmbeds, registerTreeInteractions, registerTreeRoles, unregisterTreeComponents, unregisterTreeEmbeds, unregisterTreeInteractions, unregisterTreeRoles, type TreeComponents, type TreeInteractions, type TreeRoleActions } from './tree-components'

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Content types the plugin adds (e.g. products for commerce). Slugs must start with `<name>-`. They get
     * generated tables, versions, permissions and admin screens like any collection; transactional records
     * (orders, submissions) belong in `db.tables` instead. Their tables are `db.collectionTables`.
     */
    collections?: CollectionConfig[]
    /**
     * Checks before an entry of one of the plugin's collections is published, by collection slug: rules across
     * entries (the shop: a SKU belongs to one product). Issues refuse the publish with VALIDATION.
     */
    publishChecks?: Record<string, PublishCheck>
    /**
     * Slow work a publish check of the same collection needs, by collection slug (decision 0013: the website's
     * accessibility check in a worker thread), run before the publish's transaction on the version being published, so
     * it holds no connection or row lock while it runs. What it gives reaches the plugin's publish checks as
     * `entry.prechecked`; they decide in the transaction, and core refuses with CONFLICT when the entry was saved
     * meanwhile and the publish named no version.
     */
    publishPrechecks?: Record<string, PublishPrecheck>
    /**
     * Checks before an entry of one of the plugin's collections is saved (created, saved, restored), by collection slug,
     * in the save's transaction (decision 0013): rules the fields can't say (the website's reserved addresses, one item
     * template per collection), and tidying what belongs to the entry (its local styles of nodes that are gone). Issues
     * refuse the save with VALIDATION.
     */
    saveChecks?: Record<string, SaveCheck>
    /**
     * The checks of json fields (decision 0005), by name: a json field names one as `<plugin>:<name>` (`check`), in any
     * collection. Each `{ check(value, context, stored), empty() }` decides the field's value at every save and publish
     * and gives back the value to store; its issues refuse it. A field whose check is gone, or whose plugin is off,
     * can't be saved.
     */
    fieldChecks?: FieldChecks
    /**
     * The components the tree fields of one of the plugin's collections may hold, by collection slug (decision 0014,
     * editor plan C5): read at each save (`(db) => lookup`). Without it, a tree field refuses every component instance.
     */
    treeComponents?: Record<string, TreeComponents>
    /**
     * The action whoever adds or changes a raw HTML embed in the tree fields of one of the plugin's collections needs,
     * by collection slug (editor plan rule 1 and C5): one of the plugin's own actions. Someone without it may save
     * the entry with its embeds unchanged. Without it, a tree field refuses every embed.
     */
    treeEmbeds?: Record<string, string>
    /**
     * Who may change what in the tree fields of one of the plugin's collections, by collection slug (editor plan C6,
     * decision 0022): the plugin's own actions of a designer (anything, and the locks) and of a builder (components
     * from the library). Whoever else may save an entry is a content editor: texts, media and properties. Checked
     * against the stored version at every save. Without it, whoever may save an entry may change anything.
     */
    treeRoles?: Record<string, TreeRoleActions>
    /**
     * The interactions an island's `playInteraction` may play in the tree fields of one of the plugin's collections,
     * by collection slug (decision 0015, editor plan C7): read at each save and publish (`(db, entryId) => lookup`,
     * entryId null for a new entry). Without it, a tree field refuses every `playInteraction`.
     */
    treeInteractions?: Record<string, TreeInteractions>
  }
}

/** The collections whose tables and checks were registered through plugins, so a new load can forget them. */
let tables: string[] = []
let checked: string[] = []
let saveChecked: string[] = []
let componentCollections: string[] = []
let embedCollections: string[] = []
let roleCollections: string[] = []
let interactionCollections: string[] = []
let prechecked: string[] = []
let fieldChecked: string[] = []

registerManifestPart({
  key: 'collections',
  validate: (plugin, problems) => {
    for (const collection of plugin.collections ?? []) {
      const problem = namespaceProblem(plugin.name, 'collection', collection.slug, 'dash')
      if (problem) problems.push(problem)
      if (!plugin.db?.collectionTables?.[collection.slug]) problems.push(`collection "${collection.slug}" has no tables: run shade-plugin collections and its db:generate, and declare db.collectionTables`)
    }
    problems.push(...repeatProblems('collection', (plugin.collections ?? []).map(collection => collection.slug)))
    // What it shares with the plugins that require it (decision 0009): its own collections only.
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    const shared = plugin.shares?.collections
    for (const slug of Array.isArray(shared) ? shared : []) {
      if (typeof slug === 'string' && !own.has(slug)) problems.push(`shares.collections: "${slug}" is not one of the plugin's own collections`)
    }
    // Tables only for the plugin's own collections: registering another's would throw halfway through a load.
    for (const slug of Object.keys(plugin.db?.collectionTables ?? {})) {
      const problem = namespaceProblem(plugin.name, 'collection table', slug, 'dash')
      if (problem) problems.push(problem)
    }
  },
  // The content model as a whole: built-in and plugins' collections that refer to each other. And a
  // plugin's own actor (decision 0008) may be granted core's collections, its own and those shared by a plugin it
  // requires (decision 0009), never any other plugin's.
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
  // Registered once every plugin's tables are: the collections and their permissions.
  finish: plugins => registerContentModel(plugins)
})

registerManifestPart({
  key: 'publishChecks',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const collection of Object.keys(plugin.publishChecks ?? {})) {
      if (!own.has(collection)) problems.push(`publish check on "${collection}" must be on one of the plugin's own collections`)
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
      if (!own.has(collection)) problems.push(`publish precheck on "${collection}" must be on one of the plugin's own collections`)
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
  key: 'treeComponents',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const [collection, components] of Object.entries(plugin.treeComponents ?? {})) {
      if (!own.has(collection)) problems.push(`treeComponents of "${collection}" must be for one of the plugin's own collections`)
      if (typeof components !== 'function') problems.push(`treeComponents of "${collection}" must be a function (db) => lookup`)
    }
  },
  reset: () => {
    for (const collection of componentCollections) unregisterTreeComponents(collection)
    componentCollections = []
  },
  register: (plugin) => {
    for (const [collection, components] of Object.entries(plugin.treeComponents ?? {})) {
      registerTreeComponents(collection, components)
      componentCollections.push(collection)
    }
  }
})

registerManifestPart({
  key: 'treeEmbeds',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const [collection, action] of Object.entries(plugin.treeEmbeds ?? {})) {
      if (!own.has(collection)) problems.push(`treeEmbeds of "${collection}" must be for one of the plugin's own collections`)
      if (typeof action !== 'string' || !action.startsWith(`${plugin.name}.`)) problems.push(`treeEmbeds of "${collection}" must name one of the plugin's own actions (${plugin.name}.…)`)
    }
  },
  reset: () => {
    for (const collection of embedCollections) unregisterTreeEmbeds(collection)
    embedCollections = []
  },
  register: (plugin) => {
    for (const [collection, action] of Object.entries(plugin.treeEmbeds ?? {})) {
      registerTreeEmbeds(collection, action)
      embedCollections.push(collection)
    }
  }
})

registerManifestPart({
  key: 'treeInteractions',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const [collection, interactions] of Object.entries(plugin.treeInteractions ?? {})) {
      if (!own.has(collection)) problems.push(`treeInteractions of "${collection}" must be for one of the plugin's own collections`)
      if (typeof interactions !== 'function') problems.push(`treeInteractions of "${collection}" must be a function (db, entryId) => lookup`)
    }
  },
  reset: () => {
    for (const collection of interactionCollections) unregisterTreeInteractions(collection)
    interactionCollections = []
  },
  register: (plugin) => {
    for (const [collection, interactions] of Object.entries(plugin.treeInteractions ?? {})) {
      registerTreeInteractions(collection, interactions)
      interactionCollections.push(collection)
    }
  }
})

registerManifestPart({
  key: 'treeRoles',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const [collection, actions] of Object.entries(plugin.treeRoles ?? {})) {
      if (!own.has(collection)) problems.push(`treeRoles of "${collection}" must be for one of the plugin's own collections`)
      for (const role of ['design', 'build'] as const) {
        const action = (actions as Partial<TreeRoleActions> | null)?.[role]
        if (typeof action !== 'string' || !action.startsWith(`${plugin.name}.`)) problems.push(`treeRoles of "${collection}" must name one of the plugin's own actions as ${role} (${plugin.name}.…)`)
      }
    }
  },
  reset: () => {
    for (const collection of roleCollections) unregisterTreeRoles(collection)
    roleCollections = []
  },
  register: (plugin) => {
    for (const [collection, actions] of Object.entries(plugin.treeRoles ?? {})) {
      registerTreeRoles(collection, actions)
      roleCollections.push(collection)
    }
  }
})

registerManifestPart({
  key: 'saveChecks',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const [collection, check] of Object.entries(plugin.saveChecks ?? {})) {
      if (!own.has(collection)) problems.push(`save check on "${collection}" must be on one of the plugin's own collections`)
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
    }
  },
  // A json field of the plugin's own collections that names one of its own checks names one it has: a typo fails the
  // load, not every save. Another plugin's check is looked up at each save (deny by default when it is missing).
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
