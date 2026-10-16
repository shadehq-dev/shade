import { registerPluginSlot } from '../../../platform/plugins/slots'
import { registerRetention, type RetentionTarget } from './retention'

declare module '../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Personal data the plugin keeps, and how long (decision 0026). Each kind gets a period in Settings (its default,
     * never below `minDays`); the core retention job calls `purge` with the cut-off, also while the plugin is off.
     * Keys are prefixed with the plugin name (`messages` → `appointments.appointments`); labels are admin translation keys.
     */
    retention?: RetentionTarget[]
  }
}

registerPluginSlot({
  key: 'retention',
  register: (plugin) => {
    for (const target of plugin.retention ?? []) registerRetention({ ...target, key: `${plugin.name}.${target.key}` })
  }
})
