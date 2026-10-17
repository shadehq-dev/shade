import * as z from 'zod'
import { Id } from './common'

/*
 * Who performs a call (decision 0048: the kernel's own types). Users (editors, tokens) and the API build actors;
 * permissions check them. Browser-safe: the admin uses these too.
 */

export const Role = z.enum(['admin', 'editor', 'ai'])
export type Role = z.infer<typeof Role>

/** Which surface a call came through. Stored on audit entries. */
export const Via = z.enum(['admin', 'api', 'mcp', 'cli'])
export type Via = z.infer<typeof Via>

/** A custom role's key (decision 0036): `blog-editor`. */
export const RoleKey = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40)

/**
 * What a data token may do per collection (decision 0041): `read`, or `write` (also create, update, delete and
 * publish). Keys are collection slugs.
 */
export const TokenGrants = z.record(z.string().regex(/^[a-z][a-z0-9-]*$/).max(100), z.enum(['read', 'write']))
export type TokenGrants = z.infer<typeof TokenGrants>

/** A user as other parts show them (the audit screen's people): who, not what they may do. */
export interface UserSummary {
  id: string
  name: string
  email: string
}

/** The authenticated principal performing a call. Carried in `ServiceContext.actor`. */
export const Actor = z.object({
  id: Id,
  role: Role,
  name: z.string(),
  /** An editor's custom role key (decision 0036): `can` then checks that role's actions instead of the editor's. */
  customRole: RoleKey.nullish(),
  /** Set for a read API token: only `….read` actions are allowed, whatever the owner's role (`can`). */
  readOnly: z.literal(true).optional(),
  /** Set for a build API token (with `readOnly`): it may also report builds (`deploy.report`), nothing else. */
  build: z.literal(true).optional(),
  /** Set for a data token (decision 0041): only these collections, with this access, within the owner's role. */
  grants: TokenGrants.optional()
})
export type Actor = z.infer<typeof Actor>
