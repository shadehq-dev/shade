import * as z from 'zod'
import { CapabilityDataSchema } from '../../../kernel/plugins/capabilities/index.ts'

/**
 * The most a plugin's private files may hold together: 1 GB (decision 0010 point 21; Q1 of the core boundary batches,
 * 15 November 2026). They are for small files (invoices, shipping labels, UBL, signatures), and every byte is in the
 * database and in each backup. A plugin that needs large private files brings that decision back.
 */
export const PLUGIN_FILES_TOTAL_MAX_BYTES = 1024 * 1024 * 1024

/**
 * `files` (decision 0010 point 21): the plugin's total, and what its files hold. Files about a person are found and
 * erased through the plugin's own personal data part (`personal: 'person'`); per user (`'user'`, found by the user's
 * account and erased with it, decision 0018) is not built for files, so it is refused rather than promised.
 */
export const FilesParamsSchema = z.strictObject({
  maxBytes: z.number().int().min(1).max(PLUGIN_FILES_TOTAL_MAX_BYTES, { message: 'Private files hold at most 1 GB together', params: { key: 'files.errors.totalTooLarge' } }),
  data: CapabilityDataSchema.refine(data => data.personal !== 'user', { message: 'Files are not kept per user: use personal "person", and find and erase them in the plugin\'s personalData part', params: { key: 'files.errors.notPerUser' }, path: ['personal'] })
})
