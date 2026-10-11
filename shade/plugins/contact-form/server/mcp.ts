import type { PluginMcpTool } from '../../../platform/plugins'
import { defineTool } from '../../../features/ai/server/mcp'
import { ListSubmissionsQuery } from '../shared/schema'

/**
 * Read-only tool listing recent submissions.
 * `admin-only`: submissions contain visitors' personal data (names, emails, messages), which should not
 * be sent to an AI provider by default. Switch to `safe-for-ai` only with the client's consent, and then
 * also grant `contact-form.submissions.read` to the ai role in the manifest.
 */
export const listSubmissionsTool: PluginMcpTool = {
  exposure: 'admin-only',
  spec: defineTool({
    name: 'contact_form_list_submissions',
    description: 'List recent contact form submissions (name, email, message, read state), newest first.',
    action: 'contact-form.submissions.read',
    readOnly: true,
    input: ListSubmissionsQuery.pick({ search: true, page: true, perPage: true, unreadOnly: true }),
    // TODO(07-plugins): listSubmissions(ctx, input)
    handler: async () => {
      throw new Error('Not implemented')
    }
  })
}
