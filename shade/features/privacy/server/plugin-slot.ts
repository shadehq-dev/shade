import { registerPluginSlot } from '../../../platform/plugins/slots'
import { registerPersonalData, type PersonalDataSource } from './privacy'

declare module '../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Personal data the plugin keeps about people, by email address (decision 0019): what to show and export when
     * someone asks, and how to erase it, or why the law keeps it (`keepReason`). Used also while the plugin is off.
     * Keys are prefixed with the plugin name; labels are admin translation keys.
     */
    personalData?: PersonalDataSource[]
  }
}

registerPluginSlot({
  key: 'personalData',
  register: (plugin) => {
    for (const source of plugin.personalData ?? []) registerPersonalData({ ...source, key: `${plugin.name}.${source.key}` })
  }
})
