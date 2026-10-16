import { registerPluginSlot } from '../../../platform/plugins/slots'
import { registerDataSource, type DataSource } from './sources'

declare module '../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /** Data sources for data blocks (decision 0013); names are `<plugin>.<name>`. */
    dataSources?: DataSource[]
  }
}

registerPluginSlot({
  key: 'dataSources',
  validate: (plugin, problems) => {
    for (const source of plugin.dataSources ?? []) {
      if (!source.name.startsWith(`${plugin.name}.`)) problems.push(`data source "${source.name}" must start with "${plugin.name}."`)
    }
  },
  register: (plugin) => {
    for (const source of plugin.dataSources ?? []) registerDataSource(source)
  }
})
