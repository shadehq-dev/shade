/** Where core's migrations are, from SHADE's root. */
export const MIGRATIONS: string
/** Whether a migration renames a table or a column. */
export function renames(sql: string): boolean
/** The README's rows, by migration tag. */
export function readmeRows(readme: string): Map<string, string>
/** What is missing: a header comment, a README row, or a rename's test, one line per problem. */
export function migrationProblems(dir?: string, checkout?: string): string[]
