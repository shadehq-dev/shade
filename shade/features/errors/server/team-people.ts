import type { DbOrTx } from '../../../kernel/db/index.ts'

/*
 * What errors asks of the team without importing it (decision 0004, point 7; the team registers at load): the
 * addresses of the active admins an alert is emailed to, and the account an email address belongs to. The team uses errors (its alert rules), so errors cannot use the team; and the
 * team's tables are the team's alone (decision 0004, point 20.2). Until the team registers, nobody is known.
 */

export interface TeamPeople {
  /** The addresses of the active admins. */
  adminEmails: (db: DbOrTx) => Promise<string[]>
  /** The id of the account with this (lowercase) address, or null. */
  accountIdOf: (db: DbOrTx, email: string) => Promise<string | null>
}

let registered: TeamPeople = { adminEmails: async () => [], accountIdOf: async () => null }

/** The team registers how its members are found. */
export function setTeamPeople(people: TeamPeople): void {
  registered = people
}

export const teamPeople = (): TeamPeople => registered
