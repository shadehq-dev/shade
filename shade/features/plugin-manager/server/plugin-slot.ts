import { registerPluginSlot } from '../../../platform/plugins/slots'
import type { FieldDescriptor } from '../../entries/shared'

declare module '../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Settings edited on the Plugins page with the standard field components (decision 0011). A plugin whose
     * required settings are empty "needs setup" and cannot be switched on. Its server code reads them with
     * `getPluginSettings`.
     */
    settings?: {
      fields: FieldDescriptor[]
      /**
       * Names of top-level text fields that hold secrets (API keys, webhook signing secrets): encrypted in the
       * database and never sent back to the browser.
       */
      secrets?: readonly string[]
    }
  }
}

registerPluginSlot({
  key: 'settings',
  /** Field names unique; `secrets` name top-level text fields; webhook routes name one of them. */
  validate: (plugin, problems) => {
    const names = new Set<string>()
    for (const field of plugin.settings?.fields ?? []) {
      if (names.has(field.name)) problems.push(`setting "${field.name}" is declared twice`)
      names.add(field.name)
    }
    const secrets = new Set<string>(plugin.settings?.secrets ?? [])
    for (const secret of secrets) {
      const field = plugin.settings?.fields.find(candidate => candidate.name === secret)
      if (field?.kind !== 'text') problems.push(`secret "${secret}" must be a text setting`)
    }
    for (const route of plugin.server?.routes ?? []) {
      if (route.webhook && !secrets.has(route.webhook.secret)) problems.push(`webhook route ${route.path}: "${route.webhook.secret}" is not a secret setting`)
    }
  },
  // Uploaded plugins have settings too; stored like any plugin's.
  uploaded: () => {}
})
