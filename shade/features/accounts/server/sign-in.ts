import type { DbOrTx } from '../../../kernel/db/index.ts'

/*
 * What other parts do when an account signs in with a confirmed address (decision 0053 point 6.3: contacts confirms the
 * contact of the address and links it to the account). Registered by those parts, so accounts imports none of them.
 */

export type SignInListener = (db: DbOrTx, account: { id: string, email: string }) => Promise<void>

const listeners: SignInListener[] = []

/** Adds what runs after an account signed in with a confirmed address. */
export function onAccountSignIn(listener: SignInListener): void {
  if (!listeners.includes(listener)) listeners.push(listener)
}

/** Runs every listener, in the order they were added (Better Auth's session hook, `auth.ts`). */
export async function accountSignedIn(db: DbOrTx, account: { id: string, email: string }): Promise<void> {
  for (const listener of listeners) await listener(db, account)
}
