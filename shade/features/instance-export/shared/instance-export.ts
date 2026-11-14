import * as z from 'zod'

/*
 * Exporting an instance (decision 0003 point 11, Part 1): one readable `.tar` of its content, beside the encrypted backup. What
 * the admin sends and gets back.
 */

/** The export's format, in its `manifest.json`. */
export const INSTANCE_EXPORT_FORMAT = 'shade-export/1'

/**
 * What an export holds: the whole instance (`instance`, the admin's download, points 11.1 to 11.6), or its content and
 * settings without any person (`content`, the console's `export --content`, point 11.12).
 */
export type InstanceExportScope = 'instance' | 'content'

/** `POST /api/instance/export/confirm`: signing in again, with the password and a two-factor code or a passkey. */
export const ConfirmInstanceExportInput = z.strictObject({
  password: z.string().min(1).max(256),
  /** A TOTP or backup code. */
  code: z.string().trim().min(1).max(40).optional(),
  /** A passkey assertion (WebAuthn), as the browser gives it. */
  passkey: z.record(z.string(), z.unknown()).optional()
}).refine(input => (input.code === undefined) !== (input.passkey === undefined), { message: 'Give a two-factor code or a passkey, not both and never neither', params: { key: 'common.errors.codeOrPasskey' }, path: ['code'] })
export type ConfirmInstanceExportInput = z.infer<typeof ConfirmInstanceExportInput>

/** `POST /api/instance/export`: the ticket the confirmation gave (a form field, so the browser saves the file itself). */
export const InstanceExportInput = z.strictObject({ ticket: z.string().min(1).max(200) })
export type InstanceExportInput = z.infer<typeof InstanceExportInput>

/** The admin's own second factors and whether email is set up, for the dialog. */
export interface InstanceExportFactors {
  twoFactor: boolean
  passkey: boolean
  email: boolean
}

/** One file of the export, as `manifest.json` lists it. */
export interface InstanceExportFile {
  path: string
  bytes: number
  /** The lines of an NDJSON file (one row each); null for any other file. */
  rows: number | null
  sha256: string
}

/** The export's `manifest.json`. */
export interface InstanceExportManifest {
  format: typeof INSTANCE_EXPORT_FORMAT
  /** What it holds; the import takes only a content export (point 11.12). */
  scope: InstanceExportScope
  shadeVersion: string
  /** The instance's own address (the admin's), and the site's. */
  address: string | null
  siteUrl: string
  languages: { default: string, others: string[] }
  createdAt: string
  plugins: { name: string, version: string, trusted: boolean, enabled: boolean }[]
  /** Media whose original was not in storage when the export was made: in `media/media.ndjson`, without a file. */
  missingMedia: string[]
  /** Every other file of the export, in the order they are in it. */
  files: InstanceExportFile[]
}
