import * as z from 'zod'

import type { ReleaseKey } from './release-keys.ts'

import { verifiedSigner, type TrustedModuleKey } from './signing.ts'

/*
 * A flavour's sample content, as one signed file in the catalogue (decision 0019 point 5.5, batch RS6f):
 * `sample/<flavour>.json`, canonical JSON signed by a release key of the image with `kind: 'sample'` inside the
 * signed bytes, so a signature made for another kind of file is never read as sample content. The signed bytes hold
 * the whole bundle: every file of a content export (`instance-export`) by its path — the text files as their text,
 * a media original as base64 — so one signature covers all of it and the instance imports the bundle through the
 * instance import's path (`features/instance-export/server/import.ts`), recording every imported row in
 * `sample_items`. The release job (RS6h) writes the file and checks it holds nothing but the flavour's neutral
 * sample data. Pure format and checks here; the fetch is the module manager's (`modules/packages/packages/server`), the
 * import and the removal the export module's. Server only (node:crypto through `signing.ts`).
 */

const KEY_ID = /^[a-z0-9][a-z0-9-]{0,39}$/

const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** A file's path in the bundle, as a content export names it: no `..`, no leading slash, a bounded length. */
const PATH = /^(?!.*\.\.)(?!\/)[a-zA-Z0-9][a-zA-Z0-9._/-]{0,299}$/

const Name = z.string().regex(NAME, 'Use lowercase letters, digits and dashes').min(2).max(40)

const DateText = z.string().regex(DATE, 'A date, YYYY-MM-DD').refine(value => !Number.isNaN(Date.parse(value)), 'A real date')

const Sequence = z.number().int().min(1)

const signature = z.looseObject({ key: z.string(), value: z.string() })

/** One file of the bundle: its text, or its bytes as base64 (a media original) — never both, never neither. */

const BundleFile = z.union([z.object({ text: z.string().max(64 * 1024 * 1024) }).strict(), z.object({ base64: z.string().max(96 * 1024 * 1024) }).strict()])

const SampleFile = z.object({
  kind: z.literal('sample'),
  /** The flavour's id, as its manifest in the signed index names it. */
  id: Name,
  sequence: Sequence,
  date: DateText,
  /** The content export's files, by their paths in the export. */
  files: z.record(z.string().regex(PATH, 'A path in the export'), BundleFile).refine(files => Object.keys(files).length <= 1000, 'At most 1000 files'),
  signature
}).strict()

/** One file of the sample bundle, as `verifySampleContent` gives it. */

export type SampleBundleFile = { text: string } | { base64: string }

/** The signed sample file, verified. */

export interface SampleContent {
  /** The flavour's id, as the file names it. */
  id: string
  sequence: number
  date: string
  /** The content export's files, by their paths in the export. */
  files: Readonly<Record<string, SampleBundleFile>>
  /** The release key id whose signature verified the file. */
  signedBy: string
}

/** The release keys as signers, the shape `verifiedSigner` reads. */

const releaseSignersOf = (releaseKeys: readonly ReleaseKey[]): TrustedModuleKey[] => releaseKeys.map(key => ({ name: key.id, publicKey: key.publicKey }))

/**
 * The sample file as a parsed file, verified: a release key of the image signed it (an operator's key is refused —
 * only release keys sign sample content, as the index and a flavour list), and its files are well-formed. Throws an
 * Error saying which check failed: a forged or altered file is refused, never read.
 */
export function verifySampleContent(json: unknown, releaseKeys: readonly ReleaseKey[]): SampleContent {
  const parsed = SampleFile.safeParse(json)
  if (!parsed.success) throw new Error(`The sample content is not valid: ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
  const file = parsed.data
  const signer = verifiedSigner(file as unknown as Record<string, unknown>, releaseSignersOf(releaseKeys))
  if (!signer) throw new Error('The sample content is refused: it is not signed by a release key of this image')
  return { id: file.id, sequence: file.sequence, date: file.date, files: file.files, signedBy: signer }
}

/** Whether a key id names a release key of the image (kept for the checks that name a signer, as the index does). */
export function isReleaseKeyId(releaseKeys: readonly ReleaseKey[], id: string): boolean {
  return releaseKeys.some(key => key.id === id && KEY_ID.test(key.id))
}
