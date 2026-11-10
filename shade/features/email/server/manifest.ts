import * as z from 'zod'
import { registerCapability } from '../../../kernel/plugins/capabilities/index.ts'

/*
 * The email capability (decision 0008 point 1, decision 0010 point 7), registered by email, its provider: send email
 * through the instance's email provider. Untrusted plugins send only to the instance's admins (the bridge's
 * `email.admins`), never to other addresses. A plugin with it is switched on only once email is set up, and email
 * cannot be switched off while a plugin that is on needs it (provider settings, `CAPABILITY_SERVICE`). No manifest
 * part of its own: nothing in a manifest derives it, so a plugin declares it.
 */
registerCapability<Record<string, never>>({
  name: 'email',
  settings: 'email',
  sandboxName: 'email:send',
  allowedFor: 'both',
  params: z.strictObject({}),
  lines: () => [],
  canBeOptional: true,
  available: () => true
})
