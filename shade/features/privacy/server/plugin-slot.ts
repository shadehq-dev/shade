import { pluginKey, repeatProblems, shortKeyProblem } from '../../../platform/plugins/names'
import { registerPluginSlot } from '../../../platform/plugins/slots'
import { registerPersonalData, unregisterPersonalData, type PersonalDataSource } from './privacy'

declare module '../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Personal data the plugin keeps about people, by email address (decision 0019): what to show and export when
     * someone asks, and how to erase it, or why the law keeps it (`keepReason`). Used also while the plugin is off.
     * Keys are short; SHADE registers them as `<plugin>.<key>`. Labels are admin translation keys.
     */
    personalData?: PersonalDataSource[]
  }
}

/** The sources registered through plugins, so a new load can forget them. */
let registered: string[] = []

registerPluginSlot({
  key: 'personalData',
  validate: (plugin, problems) => {
    for (const source of plugin.personalData ?? []) {
      const problem = shortKeyProblem('personal data source', source.key)
      if (problem) problems.push(problem)
      if (!source.erase && !source.keepReason) problems.push(`personal data source "${source.key}" needs erase or a keepReason`)
    }
    problems.push(...repeatProblems('personal data source', (plugin.personalData ?? []).map(source => source.key)))
  },
  reset: () => {
    for (const key of registered) unregisterPersonalData(key)
    registered = []
  },
  register: (plugin) => {
    for (const source of plugin.personalData ?? []) {
      const key = pluginKey(plugin.name, source.key)
      registerPersonalData({ ...source, key })
      registered.push(key)
    }
  }
})
