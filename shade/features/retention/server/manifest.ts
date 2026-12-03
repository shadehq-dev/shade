import { pluginCallback } from '../../../kernel/context.ts'
import { pluginKey, repeatProblems, shortKeyProblem } from '../../../kernel/plugins/names.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { registerRetention, unregisterRetention, type RetentionTarget } from './retention.ts'

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Personal data the plugin keeps, and how long (decision 0017). Each kind gets a period in Settings (its default,
     * never below `minDays`); the core retention job calls `purge` with the cut-off, also while the plugin is off. A kind
     * that only limits a capability's data (`capabilities.kv.data.retention`, files) needs no `purge`: SHADE purges that.
     * Keys are short (`appointments`); SHADE registers them as `<plugin>.<key>`. Labels are admin translation keys.
     */
    retention?: RetentionTarget[]
  }
}

/** The kinds registered through plugins, so a new load can forget them. */
let registered: string[] = []

registerManifestPart({
  key: 'retention',
  validate: (plugin, problems) => {
    for (const target of plugin.retention ?? []) {
      const problem = shortKeyProblem('retention kind', target.key)
      if (problem) problems.push(problem)
      if (target.defaultDays < target.minDays) problems.push(`retention kind "${target.key}": its default is below its minimum`)
    }
    problems.push(...repeatProblems('retention kind', (plugin.retention ?? []).map(target => target.key)))
  },
  reset: () => {
    for (const key of registered) unregisterRetention(key)
    registered = []
  },
  register: (plugin) => {
    for (const target of plugin.retention ?? []) {
      const key = pluginKey(plugin.name, target.key)
      registerRetention({ ...target, key, plugin: plugin.name, ...(target.purge ? { purge: pluginCallback(plugin.name, target.purge) } : {}) })
      registered.push(key)
    }
  }
})
