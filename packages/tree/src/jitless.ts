import { config } from 'zod'

/*
 * `@shadestack/tree/jitless`: zod without its compiled parsers, for a page whose Content-Security-Policy refuses
 * `new Function` (the website editor's canvas, decision 0021). Making an object schema, zod tries `new Function` to see
 * whether it may compile one, and such a policy refuses it and reports a `script-src` violation. Imported first, before
 * any module that makes a schema (`@shadestack/client/canvas` does). Only in a browser: a server keeps zod's compiled
 * parsers, and so does the rest of a frontend's server code.
 */
if (typeof document !== 'undefined') config({ jitless: true })
