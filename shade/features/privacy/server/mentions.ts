import { sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

/** What a local part may hold (letters, digits, `_` and most characters RFC 5322 allows; not `=`, `?` and `/`, which mark key=value text and URLs), as a regex set body. */
const LOCAL_PART = '\\w.%+!#$&\'*^`{|}~-'

/** A `%XX` escape that decodes to a separator (tab, line break, space, `"()`, `,/:;<=>?[]`), as a regex. */
const SEPARATOR_ESCAPE = '%(0[9ad]|2[0289cf]|3[abcdef]|5[bd])'

/**
 * Rows whose jsonb column names `email` anywhere in it (review foundation 10): a webhook delivery's message, a plugin's
 * backup. The address counts only where it stands as a whole address, in a string value or in an object key: the
 * character before it must not be one a local part can contain (letters, digits, `_`, `.`, `%`, `+`, `-` and the other
 * characters RFC 5322 allows in an unquoted local part: see `LOCAL_PART`), except a `%XX` escape that decodes to a separator, as URL-encoded text puts there (`%20ann@shop.nl`,
 * `%3Cann@shop.nl%3E`); `_` stays a local-part character, so `_ann@shop.nl_` is another address. The
 * one after it must not continue the domain (a letter, a digit, `-`, or a `.` followed by a letter or a digit). So
 * `Ann <ann@shop.nl>`, `ann@shop.nl,bob@x.nl` and "Mail ann@shop.nl." name `ann@shop.nl`; `joann@shop.nl`,
 * `ann@shop.nl.example.org` and `ann@shop.nlx` do not. Case does not matter.
 *
 * Each string is tested after JSON unescaping (jsonpath `like_regex`), so a `\n` before the address is a newline, not
 * a letter. The pattern travels as one bound jsonpath parameter, never as SQL text. For a value at a known place,
 * compare that place instead (a form's answers, an audit entry's `meta`).
 */
export function mentionsAddress(column: AnyPgColumn, email: string): SQL {
  const address = email.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')
  const pattern = JSON.stringify(`(^|[^${LOCAL_PART}]|${SEPARATOR_ESCAPE})${address}($|[^\\w.-]|\\.($|[^\\w]))`)
  // Flag s: without it Postgres makes a negated set refuse a newline, so a newline before the address would not count as a boundary.
  const inValues = `$.** ? (@ like_regex ${pattern} flag "is")`
  const inKeys = `$.** ? (@.type() == "object").keyvalue() ? (@.key like_regex ${pattern} flag "is")`
  return sql`(jsonb_path_exists(${column}, ${inValues}::jsonpath, '{}', true) or jsonb_path_exists(${column}, ${inKeys}::jsonpath, '{}', true))`
}
