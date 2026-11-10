import * as z from 'zod'
import { CapabilityDataSchema } from '../../../kernel/plugins/capabilities/index.ts'

/**
 * `files` (decision 0010 point 21): the plugin's total, and what its files hold. Files about a person are found and
 * erased through the plugin's own personal data part (`personal: 'person'`); per user (`'user'`, found by the user's
 * account and erased with it, decision 0018) is not built for files, so it is refused rather than promised.
 */
export const FilesParamsSchema = z.strictObject({
  maxBytes: z.number().int().min(1).max(10 * 1024 * 1024 * 1024),
  data: CapabilityDataSchema.refine(data => data.personal !== 'user', { message: 'Files are not kept per user: use personal "person", and find and erase them in the plugin\'s personalData part', params: { key: 'files.errors.notPerUser' }, path: ['personal'] })
})
