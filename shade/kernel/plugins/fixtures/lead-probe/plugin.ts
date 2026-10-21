import { definePlugin } from '@shadestack/plugin-sdk/server'

/** The submissions it already refused once, so the admin's "send again" gets through. */
const refused = new Set<string>()

/**
 * A fixture of core's tests (decision 0010): a plugin that receives the submissions of the forms an admin connects to
 * it. It keeps nothing: a submission whose first answer is `fail-once` fails the first time, as a plugin whose
 * service is down would, and is taken when it is sent again. The browser tests install it; no instance ever has it.
 */
export default definePlugin({
  name: 'lead-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin receiving form submissions.',
  // What it may do (decision 0008): what its parts need, and email, optional, for the Plugins page's switch.
  capabilities: { forms: {}, email: { need: 'optional' } },
  forms: {
    onSubmission: async (_ctx, submission) => {
      if (submission.fields[0]?.value === 'fail-once' && !refused.has(submission.id)) {
        refused.add(submission.id)
        throw new Error('The lead service is down')
      }
    }
  }
})
