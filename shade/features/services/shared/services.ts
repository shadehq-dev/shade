import * as z from 'zod'

/*
 * The client's services (decision 0024): programs in any language that run beside the instance, approved here before
 * anything runs. A service's declaration, `service.json`, mirrors shade-host's (`src/declaration.ts`): what one program
 * is and what it needs, in the words of the capabilities declaration (decision 0008): the hosts it calls (`network`),
 * the SHADE actions its token may perform (`uses`) and the personal data it keeps (`personalData`). Keep both in step.
 */

/** A service's name: lowercase letters, digits and dashes, as a plugin's. */
export const ServiceName = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40)

/** An image pinned by its digest, so what was approved is exactly what runs: `ghcr.io/acme/model@sha256:…`. */
export const PinnedImage = z.string().max(300)
  .regex(/^[a-z0-9][a-z0-9._/:-]*@sha256:[a-f0-9]{64}$/, 'Pin the image by its digest: <image>@sha256:<64 hex digits>')

/** A public host name (`api.example.com`), never an address or a local name. */
const PublicHost = z.string().max(253)
  .regex(/^(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/, 'Use a host name such as api.example.com')
  .refine(host => !/\.\d+$/.test(host) && !/\.(?:local|localhost|internal|lan|home\.arpa)$/.test(host), 'Use a public host name, not an address or a local name')

/** A SHADE action the service's token may perform (decision 0024 point 5): `collections.posts.read`. */
const Action = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/, 'Use an action\'s name, such as collections.posts.read').max(200)

export const ServiceDeclaration = z.strictObject({
  name: ServiceName,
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
    personalData: z.strictObject({ purpose: z.string().min(1).max(200), kept: z.enum(['user', 'person']) }).optional()
  }).default({})
})
export type ServiceDeclaration = z.infer<typeof ServiceDeclaration>

/** Where a service stands: waiting for an admin, approved (it has a token), or revoked (its token is gone). */
export const ServiceStatus = z.enum(['pending', 'approved', 'revoked'])
export type ServiceStatus = z.infer<typeof ServiceStatus>

/** A service as the Services screen shows it. */
export interface ServiceView {
  name: string
  description: string
  declaration: ServiceDeclaration
  /** The image's digest (`sha256:…`): what an approval is for. */
  imageDigest: string
  status: ServiceStatus
  /** The admin who approved it, by name; null while pending, or when that admin is gone. */
  approvedBy: string | null
  approvedAt: string | null
  /** The first characters of its token while approved, to recognise it; null otherwise. */
  tokenPrefix: string | null
  /**
   * Approved, but its token no longer works: it belongs to the admin who approved it, who was deactivated or removed.
   * Revoke the service and approve it again for a new token.
   */
  tokenStopped: boolean
  createdAt: string
  updatedAt: string
}

/** `POST /api/services`: a declaration as pasted (`service.json`), checked by the service. */
export const RegisterServiceInput = z.strictObject({ declaration: z.unknown() })
export type RegisterServiceInput = z.infer<typeof RegisterServiceInput>

/**
 * `POST /api/services/:name/approve`: the service's name typed, and signing in again: the password with a two-factor
 * (or backup) code, or the password with a passkey, never the password alone.
 */
export const ApproveServiceInput = z.strictObject({
  confirm: z.string().max(40),
  password: z.string().min(1).max(256),
  /** A TOTP or backup code. */
  code: z.string().trim().min(1).max(40).optional(),
  /** A passkey assertion (WebAuthn), as the browser gives it. */
  passkey: z.record(z.string(), z.unknown()).optional()
}).refine(input => (input.code === undefined) !== (input.passkey === undefined), { message: 'Give a two-factor code or a passkey, not both and never neither', path: ['code'] })
export type ApproveServiceInput = z.infer<typeof ApproveServiceInput>

/** What approving answers: the service, and its token, shown once. */
export interface ApprovedService {
  service: ServiceView
  token: string
}

/** The admin's own second factors: with neither, the screen says to set one up before it asks anything. */
export interface ServiceSecondFactors {
  twoFactor: boolean
  passkey: boolean
}
