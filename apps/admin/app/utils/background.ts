/**
 * The header the admin's background polls send (badges, the worker's and maintenance's status): the server reads the
 * session for them without extending it, so an idle open tab ends at the idle limit (Dimitri, 13 November 2026).
 * Anything the person does still extends it.
 */
export const BACKGROUND_REQUEST = { 'x-shade-background': '1' } as const
