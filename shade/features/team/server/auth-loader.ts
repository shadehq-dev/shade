import type { TeamBetterAuth, TeamSession } from './auth.ts'
import type { TeamAuthKeys, TeamAuthOptions } from './auth-common.ts'

/*
 * The team's sign-in (auth.ts, on Better Auth), loaded when an instance is first made: Better Auth and its passkey
 * plugin take about a second to import, and most of what imports core (a plugin's manifest, the admin's build,
 * `nuxt typecheck`, a worker) never signs anyone in. Everything else reaches it through the functions here, with an
 * opaque handle (`TeamAuth`): no other code, and no published declaration, sees Better Auth's types or calls it
 * (decision 0006). A refusal is SHADE's `AuthRefusal` (auth-common.ts), with Better Auth's code.
 */

export * from './auth-common.ts'
export type { TeamSession }

let loaded: typeof import('./auth.ts') | undefined
const load = async () => loaded ??= await import('./auth.ts')

/** The team's sign-in, made by `createTeamAuth`: an opaque handle for the functions below. */
export interface TeamAuth {
  /** Where the team signs in and passkeys are bound (`SHADE_ADMIN_URL`). */
  readonly address: string
}

const instances = new WeakMap<TeamAuth, TeamBetterAuth>()

/** The instance behind a handle; a handle `createTeamAuth` did not make is a bug. */
function instanceOf(auth: TeamAuth): TeamBetterAuth {
  const instance = instances.get(auth)
  if (!instance) throw new Error('Not a team sign-in made by createTeamAuth')
  return instance
}

/** The team's sign-in (decision 0006; `teamBetterAuth` in auth.ts), imported on the first call. */
export async function createTeamAuth(options: TeamAuthOptions): Promise<TeamAuth> {
  const module = await load()
  const instance = module.teamBetterAuth(options)
  const auth: TeamAuth = Object.freeze({ address: options.baseURL.replace(/\/+$/, '') })
  instances.set(auth, instance)
  return auth
}

/** The session `headers`' cookie names, or null; with `refresh`, extended at most once a day (the cookie in the answer headers). */
export async function readTeamSession(auth: TeamAuth, headers: Headers, refresh = false): Promise<{ session: TeamSession | null, headers: Headers }> {
  return (await load()).readTeamSession(instanceOf(auth), headers, refresh)
}

/** Signs in with a password: the member's id, or null when a code is needed next. An `AuthRefusal` when refused. */
export async function signInTeamMember(auth: TeamAuth, input: { email: string, password: string }, headers: Headers): Promise<{ memberId: string | null, headers: Headers }> {
  return (await load()).signInTeamMember(instanceOf(auth), input, headers)
}

/**
 * Checks a two-factor or backup code: at sign-in (`signIn`, which makes the session) or to confirm the member at this
 * session. An `AuthRefusal` when the code is wrong.
 */
export async function checkTeamCode(auth: TeamAuth, input: { code: string, backup: boolean, trustDevice?: boolean }, headers: Headers, signIn: boolean): Promise<{ memberId: string | null, headers: Headers }> {
  return (await load()).checkTeamCode(instanceOf(auth), input, headers, signIn)
}

/** Checks the signed-in member's password: an `AuthRefusal` (`INVALID_PASSWORD`) when it is wrong. */
export async function checkTeamPassword(auth: TeamAuth, password: string, headers: Headers): Promise<void> {
  return (await load()).checkTeamPassword(instanceOf(auth), password, headers)
}

/** Starts two-factor with the password: the `otpauth://` link and the backup codes. */
export async function startTeamTwoFactor(auth: TeamAuth, password: string, headers: Headers): Promise<{ totpURI: string, backupCodes: string[] }> {
  return (await load()).startTeamTwoFactor(instanceOf(auth), password, headers)
}

/** Turns two-factor off with the password. */
export async function stopTeamTwoFactor(auth: TeamAuth, password: string, headers: Headers): Promise<void> {
  return (await load()).stopTeamTwoFactor(instanceOf(auth), password, headers)
}

/**
 * Starts a sign-in through one of the team's identity providers (decision 0006 point 18): where to send the browser,
 * and the cookie that ties the provider's answer to it. An `AuthRefusal` for a provider that isn't set up.
 */
export async function startTeamOidcSignIn(auth: TeamAuth, input: { provider: string, callbackURL: string, errorCallbackURL: string }, headers: Headers): Promise<{ url: string, headers: Headers }> {
  return (await load()).startTeamOidcSignIn(instanceOf(auth), input, headers)
}

/** Ends the session of `headers`' cookie: the answer headers clear the cookie. */
export async function signOutTeamSession(auth: TeamAuth, headers: Headers): Promise<Headers> {
  return (await load()).signOutTeamSession(instanceOf(auth), headers)
}

/** Changes the signed-in member's own password and ends their other sessions: the new cookie in the answer headers. */
export async function changeOwnTeamPassword(auth: TeamAuth, input: { currentPassword: string, newPassword: string }, headers: Headers): Promise<Headers> {
  return (await load()).changeOwnTeamPassword(instanceOf(auth), input, headers)
}

/** The options for a passkey assertion, with the challenge cookie. */
export async function teamPasskeyOptions(auth: TeamAuth, headers: Headers): Promise<{ value: unknown, headers: Headers }> {
  return (await load()).teamPasskeyOptions(instanceOf(auth), headers)
}

/** Whether a passkey assertion confirms `memberId`, who is signed in already; no session is made. */
export async function confirmTeamPasskey(auth: TeamAuth, memberId: string, assertion: Record<string, unknown>, headers: Headers): Promise<boolean> {
  return (await load()).confirmTeamPasskey(instanceOf(auth), memberId, assertion, headers)
}

/** Answers one of the passkey endpoints the browser calls (`PUBLIC_AUTH_PATHS`). */
export async function handleTeamAuth(auth: TeamAuth, request: Request): Promise<Response> {
  return (await load()).handleTeamAuth(instanceOf(auth), request)
}

/**
 * A two-factor value Better Auth encrypted, encrypted again with APP_SECRET (decision 0003 point 12; auth.ts): as it is
 * when it already is. Throws when no key opens it.
 */
export async function reencryptTwoFactorValue(value: string, keys: TeamAuthKeys): Promise<string> {
  return (await load()).reencryptTwoFactorValue(value, keys)
}
