import { SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import type { TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/testing'
import { eq } from 'drizzle-orm'
import { expect } from 'vitest'
import { cookieOf, postJson, type Send } from './http.ts'

/*
 * Signing in, in the API's tests: the team's (`/api/auth/login`) and visitors' (`/api/v1/account/sign-in` …), with the one
 * password the tests give the accounts they make. For tests only.
 */

/** The password of the accounts the tests make (team members and accounts). */
export const TEST_PASSWORD = 'een-lang-genoeg-wachtwoord'

/** The service context of the command line (the system admin), for making team members and accounts' roles. */
export function systemContext(db: TestDatabase['db']): ServiceContext {
  return { db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
}

/** Signs a team member in (the response, whatever it is). */
export function teamLogin(send: Send, email: string, password = TEST_PASSWORD, headers: Record<string, string> = {}): Promise<Response> {
  return postJson({ request: send }, '/api/auth/login', { email, password }, headers)
}

/** Signs a team member in and checks it worked: their session cookie, as a request `cookie` header. */
export async function signInTeam(send: Send, email: string, headers: Record<string, string> = {}): Promise<string> {
  const response = await teamLogin(send, email, TEST_PASSWORD, headers)
  expect(response.status, `signing in ${email}`).toBe(200)
  return cookieOf(response)
}

/**
 * Signs a visitor up, confirms their address (as the admin would) and signs them in: the sign-in's response and
 * their session cookie. `headers` carry the origin and the client address of the requests.
 */
export async function signUpAccount(send: Send, db: TestDatabase['db'], email: string, headers: Record<string, string>, name = email.split('@')[0]!): Promise<{ response: Response, cookie: string }> {
  const api = { request: send }
  const up = await postJson(api, '/api/v1/account/sign-up', { name, email, password: TEST_PASSWORD }, headers)
  expect(up.ok).toBe(true)
  await tables.asOwner(db, 'accounts').update(tables.accountLogins).set({ emailVerified: true }).where(eq(tables.accountLogins.email, email))
  const response = await postJson(api, '/api/v1/account/sign-in', { email, password: TEST_PASSWORD }, headers)
  expect(response.ok).toBe(true)
  return { response, cookie: cookieOf(response) }
}

/** Signs a user in again (one `signUpAccount` made) and checks it worked: their session cookie. */
export async function signInAccount(send: Send, email: string, headers: Record<string, string>): Promise<string> {
  const response = await postJson({ request: send }, '/api/v1/account/sign-in', { email, password: TEST_PASSWORD }, headers)
  expect(response.ok, `signing in ${email}`).toBe(true)
  return cookieOf(response)
}
