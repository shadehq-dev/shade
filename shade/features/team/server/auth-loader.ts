import type { AuthRefusal, TeamAuth } from './auth.ts'
import type { TeamAuthKeys, TeamAuthOptions } from './auth-common.ts'

/*
 * The team's Better Auth (auth.ts), loaded when an instance is first made: Better Auth and its passkey plugin take about
 * a second to import, and most of what imports core (a plugin's manifest, the admin's build, `nuxt typecheck`, a
 * worker) never signs anyone in. What other code needs of it without an instance lives here and in auth-common.ts
 * (its settings, which auth.ts reads too): the functions it is called through.
 */

export * from './auth-common.ts'
export type { AuthRefusal, TeamAuth }

let loaded: typeof import('./auth.ts') | undefined
const load = async () => loaded ??= await import('./auth.ts')

/** Better Auth for editors (decision 0006; `teamBetterAuth` in auth.ts), imported on the first call. */
export async function createTeamAuth(options: TeamAuthOptions): Promise<TeamAuth> {
  return (await load()).teamBetterAuth(options)
}

/**
 * Better Auth's own refusal (a wrong password or code, a stale session), as opposed to a failure. Only an instance
 * refuses, and making one loaded Better Auth: before that, nothing is a refusal.
 */
export function isAuthRefusal(error: unknown): error is AuthRefusal {
  return loaded?.isAuthRefusal(error) ?? false
}

/** Runs `verify` (Better Auth's passkey verification) as a confirmation for `userId`: true when it confirmed them. */
export async function confirmWithPasskey(userId: string, verify: () => Promise<unknown>): Promise<boolean> {
  return (await load()).confirmWithPasskey(userId, verify)
}

/**
 * A two-factor value Better Auth encrypted, encrypted again with APP_SECRET (decision 0003 point 12; auth.ts): as it is
 * when it already is. Throws when no key opens it.
 */
export async function reencryptTwoFactorValue(value: string, keys: TeamAuthKeys): Promise<string> {
  return (await load()).reencryptTwoFactorValue(value, keys)
}
