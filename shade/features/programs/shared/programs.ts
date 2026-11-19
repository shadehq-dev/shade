import * as z from 'zod'
import type { HostedProgram, ProgramMetricSample } from '../../../kernel/ports.ts'

export type { HostedProgram, ProgramMetricSample }

/*
 * The client's programs (decision 0002 point 14): programs in any language that run beside the instance, approved here before
 * anything runs. A program's declaration, `program.json`, mirrors shade-programs' (`src/declaration.ts`): what one
 * program is and what it needs, in the words of the capabilities declaration (decision 0008): the hosts it calls
 * (`network`), the SHADE actions its token may perform (`uses`) and the personal data it keeps (`personalData`). Keep
 * both in step.
 */

/** A program's name: lowercase letters, digits and dashes, as a plugin's. */
export const ProgramName = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40)

/** An image pinned by its digest, so what was approved is exactly what runs: `ghcr.io/acme/model@sha256:…`. */
export const PinnedImage = z.string().max(300)
  .regex(/^[a-z0-9][a-z0-9._/:-]*@sha256:[a-f0-9]{64}$/, 'Pin the image by its digest: <image>@sha256:<64 hex digits>')

/** A public host name (`api.example.com`), never an address or a local name. */
const PublicHost = z.string().max(253)
  .regex(/^(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/, 'Use a host name such as api.example.com')
  .refine(host => !/\.\d+$/.test(host) && !/\.(?:local|localhost|internal|lan|home\.arpa)$/.test(host), 'Use a public host name, not an address or a local name')

/** A SHADE action the program's token may perform (decision 0002 point 14.5): `collections.posts.read`. */
const Action = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/, 'Use an action\'s name, such as collections.posts.read').max(200)

export const ProgramDeclaration = z.strictObject({
  name: ProgramName,
  description: z.string().min(1).max(300),
  image: PinnedImage,
  /** What one container may use: CPUs, memory, disk and processes. */
  limits: z.strictObject({
    cpus: z.number().min(0.1).max(8),
    memoryMb: z.number().int().min(32).max(16_384),
    diskMb: z.number().int().min(16).max(102_400),
    pids: z.number().int().min(8).max(4096).default(256)
  }),
  /** The ports it serves on, reached only through the host's sanctioned calls; none by default. */
  ports: z.array(z.number().int().min(1024).max(65_535)).max(5).default([]),
  /** What it needs, in the words of SHADE's capabilities declaration. */
  capabilities: z.strictObject({
    network: z.strictObject({ hosts: z.array(PublicHost).max(50) }).optional(),
    uses: z.array(Action).max(200).optional(),
    personalData: z.strictObject({ purpose: z.string().min(1).max(200), kept: z.enum(['account', 'person']) }).optional()
  }).default({})
})
export type ProgramDeclaration = z.infer<typeof ProgramDeclaration>

/** Where a program stands: waiting for an admin, approved (it has a token), or revoked (its token is gone). */
export const ProgramStatus = z.enum(['pending', 'approved', 'revoked'])
export type ProgramStatus = z.infer<typeof ProgramStatus>

/** A program as the Programs screen shows it. */
export interface ProgramView {
  name: string
  description: string
  declaration: ProgramDeclaration
  /** The image's digest (`sha256:…`): what an approval is for. */
  imageDigest: string
  status: ProgramStatus
  /** The admin who approved it, by name; null while pending, or when that admin is gone. */
  approvedBy: string | null
  approvedAt: string | null
  /** The first characters of its token while approved, to recognise it; null otherwise. */
  tokenPrefix: string | null
  /**
   * Approved, but its token no longer works: it belongs to the admin who approved it, who was deactivated or removed.
   * Revoke the program and approve it again for a new token.
   */
  tokenStopped: boolean
  createdAt: string
  updatedAt: string
}

/** `POST /api/programs`: a declaration as pasted (`program.json`), checked by the program. */
export const RegisterProgramInput = z.strictObject({ declaration: z.unknown() })
export type RegisterProgramInput = z.infer<typeof RegisterProgramInput>

/**
 * `POST /api/programs/:name/approve`: the program's name typed, and signing in again: the password with a two-factor
 * (or backup) code, or the password with a passkey, never the password alone.
 */
export const ApproveProgramInput = z.strictObject({
  confirm: z.string().max(40),
  password: z.string().min(1).max(256),
  /** A TOTP or backup code. */
  code: z.string().trim().min(1).max(40).optional(),
  /** A passkey assertion (WebAuthn), as the browser gives it. */
  passkey: z.record(z.string(), z.unknown()).optional()
}).refine(input => (input.code === undefined) !== (input.passkey === undefined), { message: 'Give a two-factor code or a passkey, not both and never neither', params: { key: 'common.errors.codeOrPasskey' }, path: ['code'] })
export type ApproveProgramInput = z.infer<typeof ApproveProgramInput>

/**
 * What approving answers: the program, and, on an instance without a host, its token, shown once. With a host there is
 * none to show: every start gives the program a new one through the host (step H6).
 */
export interface ApprovedProgram {
  program: ProgramView
  token?: string
  /** Why the host did not take the declaration (step H5): starting the program registers it again. */
  hostError?: string
}

/** The admin's own second factors: with neither, the screen says to set one up before it asks anything. */
export interface ProgramSecondFactors {
  twoFactor: boolean
  passkey: boolean
}

/**
 * The host as the Programs screen sees it (decision 0002 point 14; programs host plan step H5): not set up (no
 * `SHADE_PROGRAMS_URL` and `SHADE_PROGRAMS_TOKEN`), not reachable (with why), or the programs it holds, by name.
 */
export type ProgramHostState
  = | { configured: false }
    | { configured: true, reachable: false, error: string }
    | { configured: true, reachable: true, programs: Record<string, HostedProgram> }

/**
 * The `programs` capability (decision 0002 point 14.5; programs host plan step H5): the programs a trusted plugin may
 * call with `callProgram`, by name. A new name is a new line, so an update that adds one asks again.
 */
export const ProgramsParamsSchema = z.strictObject({ names: z.array(ProgramName).min(1).max(20) })
export type ProgramsParams = z.infer<typeof ProgramsParamsSchema>

/** The request headers a call may carry to a program (shade-programs' list); any other is refused. */
export const PROGRAM_CALL_HEADERS = ['accept', 'accept-language', 'content-type', 'if-match', 'if-modified-since', 'if-none-match'] as const

/** The most a call's body may be: 1 MB, as the host takes. */
export const PROGRAM_CALL_MAX_BODY_BYTES = 1024 * 1024
/** How long a call waits by default, and at most (the host's). */
export const PROGRAM_CALL_TIMEOUT_MS = 10_000
export const PROGRAM_CALL_MAX_TIMEOUT_MS = 60_000

/**
 * One call to a program (`callProgram`): a path on it (`/predict?x=1`), never an address; `GET` by default, its first
 * declared port unless another declared one is named; headers from `PROGRAM_CALL_HEADERS` only; a body of at most 1 MB.
 */
export const ProgramRequest = z.strictObject({
  method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
  path: z.string().min(1).max(2048)
    .refine(path => path.startsWith('/') && !path.startsWith('//'), 'Give a path on the program, starting with one /'),
  port: z.number().int().min(1024).max(65_535).optional(),
  headers: z.record(z.string(), z.string().max(1000)).default({})
    .transform(headers => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])))
    .refine(headers => Object.keys(headers).every(name => (PROGRAM_CALL_HEADERS as readonly string[]).includes(name)), `Only these headers go to a program: ${PROGRAM_CALL_HEADERS.join(', ')}`),
  body: z.union([z.string(), z.instanceof(Uint8Array)]).optional(),
  timeoutMs: z.number().int().min(100).max(PROGRAM_CALL_MAX_TIMEOUT_MS).default(PROGRAM_CALL_TIMEOUT_MS)
})
export type ProgramRequest = z.input<typeof ProgramRequest>

/** `GET /api/programs/:name/logs?lines=N`: how many of the last lines, 1 to 1000 (200 by default). */
export const ProgramLogsQuery = z.strictObject({ lines: z.coerce.number().int().min(1).max(1000).default(200) })
export type ProgramLogsQuery = z.input<typeof ProgramLogsQuery>

/** `GET /api/programs/:name/metrics?since=…`: the samples from that time on; the host's last day by default. */
export const ProgramMetricsQuery = z.strictObject({ since: z.iso.datetime({ offset: true }).optional() })
export type ProgramMetricsQuery = z.input<typeof ProgramMetricsQuery>

/** A program's last log lines on the host, oldest first (step H6). */
export interface ProgramLogs {
  lines: string[]
}

/** A program's samples on the host, oldest first (step H6). */
export interface ProgramMetrics {
  samples: ProgramMetricSample[]
}
