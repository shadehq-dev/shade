import type { ServiceContext } from '../../../kernel/context.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import type { ReportedError } from '../../../kernel/ports.ts'
import { registerErrorForwarder, unregisterErrorForwarder, type ErrorForwardAnswer } from './forwarding.ts'

/** What a trusted plugin offers to forward errors (decision 0019 point 11.5): one plugin per instance. */
export interface PluginErrorForwarding {
  /**
   * Called for each error stored, with a time limit of 5 seconds, before core sends it itself. Send the scrubbed error
   * where the plugin's rules say and answer `'sent'`; answer `'kept'` when the plugin's settings keep it in the instance
   * (core sends nothing either); answer `'declined'` to let core send it to `SHADE_ERROR_REPORTING_DSN` (when set). A throw or a timeout counts as declined. Send no more than the fields of
   * `error`, and a browser's text (`error.reported === 'browser'`) as the browser's.
   */
  forward: (ctx: ServiceContext, error: ReportedError) => Promise<ErrorForwardAnswer>
}

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /** Forwards errors to a server the client chose, before core's own error reporting (trusted plugins only; one per instance). */
    errorForwarding?: PluginErrorForwarding
  }
}

/** The plugin this feature part registered, so a new load can forget it. */
let registered: string | null = null

registerManifestPart({
  key: 'errorForwarding',
  validate: (plugin, problems) => {
    if (plugin.errorForwarding && typeof plugin.errorForwarding.forward !== 'function') problems.push('errorForwarding.forward must be a function')
  },
  validateAll: (plugins, problems) => {
    const names = plugins.filter(plugin => plugin.errorForwarding).map(plugin => plugin.name)
    if (names.length > 1) problems.push(`Only one plugin may forward errors, these do: ${names.join(', ')}`)
  },
  reset: () => {
    if (registered) unregisterErrorForwarder(registered)
    registered = null
  },
  register: (plugin) => {
    if (!plugin.errorForwarding) return
    registerErrorForwarder(plugin.name, plugin.errorForwarding.forward)
    registered = plugin.name
  }
  // An untrusted plugin with this part is refused: it needs no capability an untrusted plugin may have.
})
