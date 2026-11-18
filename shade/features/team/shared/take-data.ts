import * as z from 'zod'

/*
 * The one way a copy of an instance's data leaves it (decision 0003 point 10): the shared inputs of the routes
 * `/api/instance/data/:kind/…`, whatever the copy (`kind`: `backup`, `instance` or `audit`).
 */

/**
 * The admin's own second factors, whether email is set up and how many copies of the kind a day, for the dialog, with
 * what else the kind's dialog needs (the audit log's `earliest` day).
 */
export interface TakeDataFactors {
  twoFactor: boolean
  passkey: boolean
  email: boolean
  perDay: number
  [detail: string]: unknown
}

/** `POST /api/instance/data/:kind/result`: what the copy holds, as audited and emailed, with what the kind adds (the audit export's `entries` and `sha256`). */
export interface TakeDataResult {
  filename: string
  bytes: number
  [detail: string]: unknown
}

/**
 * `POST /api/instance/data/:kind/confirm`: signing in again with the password and a second factor, and what to take
 * (`options`, checked by the kind: a backup's `{ id }`, the audit log's `{ format, query }`, nothing for the instance).
 */
export const ConfirmTakeDataInput = z.strictObject({
  password: z.string().min(1).max(256),
  /** A TOTP or backup code. */
  code: z.string().trim().min(1).max(40).optional(),
  /** A passkey assertion (WebAuthn), as the browser gives it. */
  passkey: z.record(z.string(), z.unknown()).optional(),
  options: z.record(z.string(), z.unknown()).default({})
}).refine(input => (input.code === undefined) !== (input.passkey === undefined), { message: 'Give a two-factor code or a passkey, not both and never neither', params: { key: 'common.errors.codeOrPasskey' }, path: ['code'] })
export type ConfirmTakeDataInput = z.input<typeof ConfirmTakeDataInput>

/** `POST /api/instance/data/:kind` (a form field, so the browser saves the file itself) and `…/result`: the ticket the confirmation gave. */
export const TakeDataInput = z.strictObject({ ticket: z.string().min(1).max(200) })
export type TakeDataInput = z.infer<typeof TakeDataInput>
