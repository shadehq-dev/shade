/*
 * The notify part's front door (decision 0004): plugins tell people things, at once or at a set time (decision 0010
 * point 25), through channels; email is the only one so far.
 */
export * from './notify.ts'
export * from './notify.sql.ts'
