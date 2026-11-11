import type { ServiceContext } from '../../../kernel/context.ts'
import * as z from 'zod'
import { derivedLinesOf, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import type { PluginFormSubmission } from '../shared/forms.ts'
import { registerSubmissionHandler, unregisterSubmissionHandler } from './deliveries.ts'

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Receiving form submissions (decision 0010): `onSubmission` runs for each submission of a form an admin connected
     * to the plugin (on the Form submissions screen), after it is stored, as the plugin's own actor with what `uses`
     * lists. A handler that throws loses nothing: the error goes to the error log and the admin can send it again.
     * The install consent lists it ("can receive the submissions of forms you connect to it"). Whatever the plugin
     * keeps of a submission is personal data: register it in `personalData`.
     */
    forms?: { onSubmission: (ctx: ServiceContext, submission: PluginFormSubmission) => Promise<void> }
  }
}

/** The plugins whose handlers this feature part registered, so a new load can forget them. */
let registered: string[] = []

registerManifestPart({
  key: 'forms',
  validate: (plugin, problems) => {
    if (plugin.forms === undefined) return
    if (typeof plugin.forms !== 'object' || plugin.forms === null || typeof plugin.forms.onSubmission !== 'function') {
      problems.push('forms needs an onSubmission function')
    }
  },
  reset: () => {
    for (const plugin of registered) unregisterSubmissionHandler(plugin)
    registered = []
  },
  register: (plugin) => {
    if (!plugin.forms) return
    registerSubmissionHandler(plugin.name, plugin.forms.onSubmission)
    registered.push(plugin.name)
  },
  // On the consent screen, under the forms capability: it can receive the submissions of forms an admin connects to it.
  capabilityLines: plugin => (plugin.forms ? { forms: ['onSubmission'] } : {})
})

// The forms capability (decision 0008 point 9): trusted plugins only, never optional (a connected form's submissions
// are delivered whenever it is on).
registerCapability<Record<string, never>>({
  name: 'forms',
  feature: 'forms',
  allowedFor: 'trusted',
  params: z.strictObject({}),
  lines: plugin => derivedLinesOf(plugin, 'forms'),
  canBeOptional: false,
  available: () => true
})
