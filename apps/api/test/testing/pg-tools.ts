/*
 * Which Postgres client tools a test may use. `pg_dump` refuses a server newer than itself, so a client on the path is
 * only good enough when its major version is at least the server's (a runner's PostgreSQL 16 client against the test
 * container's 18 is not); otherwise the tools in the test container, which are the server's own version, are used.
 */

export type PgToolChoice = 'local' | 'container' | null

/** The major version in `pg_dump --version` output (`pg_dump (PostgreSQL) 16.4 (Ubuntu 16.4-1)`, `... 18beta1`); null when there is none. */
export function clientMajor(versionOutput: string): number | null {
  const found = /\(PostgreSQL\)\s+(\d+)/.exec(versionOutput)
  return found ? Number(found[1]) : null
}

/** The major version in `show server_version_num` (`180006` is 18.0.6; `90624` is 9.6.24). */
export function serverMajor(versionNum: string | number): number {
  return Math.floor(Number(versionNum) / 10_000)
}

/** The tools to use: those on the path when their major version is at least the server's, else the container's when theirs is; null when neither is. */
export function chooseTools(versions: { local: number | null, container: number | null, server: number }): PgToolChoice {
  if (versions.local !== null && versions.local >= versions.server) return 'local'
  if (versions.container !== null && versions.container >= versions.server) return 'container'
  return null
}
