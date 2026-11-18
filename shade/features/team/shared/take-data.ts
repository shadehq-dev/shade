import * as z from 'zod'

/*
 * The one way a copy of an instance's data leaves it (decision 0003 point 10): the shared inputs of the routes
 * `/api/instance/data/:kind/…`, whatever the copy (`kind`: `backup` now).
 */

/** The admin's own second factors and whether email is set up, for the dialog. */
export interface TakeDataFactors {
  twoFactor: boolean
  passkey: boolean
  email: boolean
}

/**
 * `POST /api/instance/data/:kind/confirm`: signing in again with the password and a second factor, and what to take
 * (`options`, checked by the kind: a backup's `{ id }`).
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

/** `POST /api/instance/data/:kind`: the ticket the confirmation gave (a form field, so the browser saves the file itself). */
export const TakeDataInput = z.strictObject({ ticket: z.string().min(1).max(200) })
export type TakeDataInput = z.infer<typeof TakeDataInput>
