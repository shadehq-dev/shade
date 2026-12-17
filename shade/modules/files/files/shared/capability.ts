import * as z from 'zod'
import { CapabilityDataSchema } from '../../../../kernel/modules/capabilities/index.ts'

/**
 * The most a module's private files may hold together: 1 GB (decision 0013 point 17; Q1 of the core boundary batches,
 * 15 November 2026). They are for small files (invoices, shipping labels, UBL, signatures), and every byte is in the
 * database and in each backup. A module that needs large private files brings that decision back.
 */
export const PLUGIN_FILES_TOTAL_MAX_BYTES = 1024 * 1024 * 1024

/**
 * `files` (decision 0013 point 17): the module's total, and what its files hold. Files about a person are found and
 * erased through the module's own personal data part (`personal: 'person'`); per user (`'account'`, found by the user's
 * account and erased with it, decision 0017) is not built for files, so it is refused rather than promised.
 */
export const FilesParamsSchema = z.strictObject({
  maxBytes: z.number().int().min(1).max(PLUGIN_FILES_TOTAL_MAX_BYTES),
  data: CapabilityDataSchema.refine(data => data.personal !== 'account', { message: 'Files are not kept per account: use personal "person", and find and erase them in the module\'s personalData part', params: { key: 'files.errors.notPerUser' }, path: ['personal'] })
})
