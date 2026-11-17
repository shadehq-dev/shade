import { definePlugin, emit, inTransaction } from '@shadestack/plugin-sdk/server'

/** How many times it refused each submission so far. */
const refused = new Map<string, number>()
/** How many tries of each kind of submission it refuses: one, or all five the queue makes. */
const REFUSES: Record<string, number> = { 'fail-once': 1, 'fail-five': 5 }

/**
 * A fixture of core's tests (decision 0010): a plugin that receives the submissions of the forms an admin connects to
 * it. It keeps nothing. A submission whose first answer is `fail-once` fails the first try, as a plugin whose service
 * is briefly down would, and the queue's next try gets through; `fail-five` fails all five tries, so it shows as not
 * delivered, and is taken when an admin sends it again. Each one it takes it tells other systems about, as the webhook
 * event `lead.received` (decision 0010 point 20, 0051). The browser tests install it; no instance ever has it.
 */
export default definePlugin({
  name: 'lead-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin receiving form submissions.',
  // What it may do (decision 0008): what its parts need, and email, optional, for the Plugins page's switch.
  capabilities: { forms: {}, email: { need: 'optional' }, webhooks: {} },
  emits: { 'lead.received': { description: 'A lead came in through a form', external: true } },
  forms: {
    onSubmission: async (ctx, submission) => {
      const refuses = REFUSES[String(submission.fields[0]?.value)] ?? 0
      const soFar = refused.get(submission.id) ?? 0
      if (soFar < refuses) {
        refused.set(submission.id, soFar + 1)
        throw new Error('The lead service is down')
      }
      // An event is written in a transaction, so it exists exactly when the change commits (decision 0051 point 3).
      await inTransaction(ctx, tx => emit(tx, 'lead.received', { type: 'submission', id: submission.id }, { form: submission.formTitle, fields: submission.fields }))
    }
  }
})
