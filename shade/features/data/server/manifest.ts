import { namespaceProblem, repeatProblems } from '../../../kernel/modules/names.ts'
import { registerManifestPart } from '../../../kernel/modules/manifest-parts.ts'
import { holdsJson } from '../../../modules/content/entries/shared/index.ts'
import { hasDataSource, registerDataSource, unregisterDataSource, type DataSource } from './sources.ts'

declare module '../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /** Data sources a page's loops read (decision 0008); names are `<module>.<name>`. */
    dataSources?: DataSource[]
  }
}

/** The sources registered through modules, so a new load can forget them. */
let registered: string[] = []

registerManifestPart({
  key: 'dataSources',
  validate: (plugin, problems) => {
    for (const source of plugin.dataSources ?? []) {
      const problem = namespaceProblem(plugin.name, 'data source', source.name, 'dot')
      if (problem) problems.push(problem)
      // A json field's check runs when an entry is saved, never on a source's parameters (decision 0008).
      if (holdsJson(source.parameters ?? [])) problems.push(`data source "${source.name}": its parameters may not hold a json field`)
    }
    problems.push(...repeatProblems('data source', (plugin.dataSources ?? []).map(source => source.name)))
  },
  // A name registered through this feature part earlier is the catalog loading again, not a clash.
  conflicts: plugin => (plugin.dataSources ?? []).filter(source => hasDataSource(source.name) && !registered.includes(source.name)).map(source => `data source "${source.name}" is already registered`),
  reset: () => {
    for (const name of registered) unregisterDataSource(name)
    registered = []
  },
  register: (plugin) => {
    for (const source of plugin.dataSources ?? []) {
      registerDataSource(source)
      registered.push(source.name)
    }
  }
})
