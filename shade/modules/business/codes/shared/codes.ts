import * as z from 'zod'

/*
 * Codes and signed links (decision 0002 point 21.8): what an owner gives to issue one, and the alphabet of codes people
 * type.
 */

/** A purpose: lower case letters, digits, dots and hyphens (`appointment-cancel`). */
export const CodePurpose = z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/, 'A purpose: lower case letters, digits, dots and hyphens')

/** At least a minute, at most a year and a day. */
const MINUTE_MS = 60_000
const MAX_TTL_MS = 366 * 24 * 60 * MINUTE_MS

export const IssueCodeInput = z.strictObject({
  purpose: CodePurpose,
  /** What it opens, as the owner names it (an id). */
  subject: z.string().min(1).max(200),
  /** How long it works. */
  expiresInMs: z.number().int().min(MINUTE_MS).max(MAX_TTL_MS),
  /** How many times it can be redeemed; 1 by default. */
  maxUses: z.number().int().min(1).max(1_000_000).default(1),
  /** The contact a link is sent to: redeeming it confirms that contact (it proves the address). */
  contactId: z.uuid().optional()
})
export type IssueCodeInput = z.input<typeof IssueCodeInput>

/** A code's text chosen by a person (`SUMMER25`): 4 to 32 letters and digits, kept in capitals. */
export const ChosenCodeText = z.string().regex(/^[A-Za-z0-9]{4,32}$/, 'A chosen code: 4 to 32 letters and digits')

export const IssueTypedCodeInput = IssueCodeInput.extend({
  /** Characters of the readable alphabet: 10 by default (50 bits), at least 6. */
  length: z.number().int().min(6).max(32).optional(),
  /**
   * The code's text, chosen instead of a random one: any letters and digits, U too, read back by case only (no O as 0).
   * It guesses more easily than a random code, so its owner's route limits tries as for any code.
   */
  text: ChosenCodeText.optional()
}).refine(input => input.text === undefined || input.length === undefined, { message: 'A chosen code has no length', params: { key: 'codes.errors.chosenLength' }, path: ['length'] })
export type IssueTypedCodeInput = z.input<typeof IssueTypedCodeInput>

export const RedeemCodeInput = z.strictObject({
  purpose: CodePurpose,
  /** The link's token, or the code as the person typed it. */
  secret: z.string().max(200)
})
export type RedeemCodeInput = z.input<typeof RedeemCodeInput>

/** Giving a use back: the code as before, and the subject it was used for, so a code issued again later is not touched. */
export const ReleaseCodeInput = RedeemCodeInput.extend({ subject: z.string().min(1).max(200) })
export type ReleaseCodeInput = z.input<typeof ReleaseCodeInput>

/** What a working code or link opens. */
export interface RedeemedCode { subject: string }

/** What a code or link that has not expired opens, and how many more times it can be redeemed (0: used up). */
export interface PeekedCode { subject: string, left: number }

/**
 * The readable alphabet of typed codes: digits and capitals without I, L, O and U (Crockford's base 32), so nothing
 * reads as another character; what a person types is read back with `normalizeCode`.
 */
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/**
 * A typed code as stored: capitals, without spaces and hyphens, `O` read as `0` and `I`/`L` as `1`. Null for a
 * character outside the alphabet.
 */
export function normalizeCode(input: string): string | null {
  const text = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return text && [...text].every(char => CODE_ALPHABET.includes(char)) ? text : null
}

/** A chosen code as stored: as typed, in capitals (spaces around it dropped). Null when it cannot be one. */
export function normalizeChosenCode(input: string): string | null {
  const text = input.trim()
  return ChosenCodeText.safeParse(text).success ? text.toUpperCase() : null
}

/*
 * What a signed link shows (decision 0002 point 21.8): data, never HTML, so SHADE's own page and a frontend's page of its
 * own render the same answer. The owner of the link's purpose gives the words; SHADE gives the answer for a link that
 * does not work.
 */

/** One option of a link's choice (a new time): the value posted back and its label. */
export const LinkChoice = z.object({ value: z.string().max(200), label: z.string().max(200) })
export type LinkChoice = z.infer<typeof LinkChoice>

/**
 * What a link shows. `open`: it can be used, with its `action` (one button, after one optional choice); `closed`: it
 * did what it was for, or can no longer (done, used, cancelled, past): words only; `invalid`: wrong or expired, the same
 * for all.
 */
export const LinkView = z.object({
  status: z.enum(['open', 'closed', 'invalid']),
  /** The language of the words (`nl`, `en-GB`). */
  language: z.string().max(35),
  title: z.string().max(200),
  /** Paragraphs. */
  text: z.array(z.string().max(2000)).max(20),
  action: z.object({
    button: z.string().max(100),
    choose: z.object({ legend: z.string().max(200), options: z.array(LinkChoice).max(200) }).optional()
  }).optional()
})
export type LinkView = z.infer<typeof LinkView>

/** A link as a frontend's page sends it back: whose purpose (`owner`, a module or `core`), which, and the token. */
export const LinkInput = z.strictObject({
  owner: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  purpose: CodePurpose,
  token: z.string().min(1).max(200)
})
export type LinkInput = z.input<typeof LinkInput>

/** Using a link: the same, with the option chosen when its action asks for one. */
export const RedeemLinkInput = LinkInput.extend({ choice: z.string().max(200).optional() })
export type RedeemLinkInput = z.input<typeof RedeemLinkInput>
