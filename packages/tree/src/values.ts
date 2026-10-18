import * as z from 'zod'
import { Expression } from './expression'
import { LanguageCode } from './names'
import { LINK_SCHEMES, urlProblem } from './urls'

/*
 * Values: everything in a node that an editor sets (an attribute, a text, a condition, a component's property) is
 * either a literal, written in the tree, or a binding, an expression the renderer resolves on the server (B4). Both
 * are tagged with `kind`, so a literal that happens to look like a binding can never be read as one.
 */

/**
 * The types of value a place in the tree expects, and an expression must produce there. B2's type checker maps its
 * types onto these.
 * - `text`: plain text (escaped when rendered); `richtext`: a rich text document (sanitised from its schema);
 * - `number`, `boolean`;
 * - `url`: a URL that passes the scheme allow-list (`urls.ts`) when rendered too, not only when saved;
 * - `link`: a `LinkLiteral`; `image`: an `ImageLiteral`;
 * - `list`: what an Each loops over.
 */
export const VALUE_TYPES = ['text', 'richtext', 'number', 'boolean', 'url', 'link', 'image', 'list'] as const
export type ValueType = typeof VALUE_TYPES[number]

/** A value written in the tree. */
export interface Literal<T> {
  kind: 'literal'
  value: T
}

/** A value an expression gives when the page is rendered. Where it may stand and what it reads: `validateTree`. */
export interface Binding {
  kind: 'binding'
  expression: Expression
}

/** A literal or a binding. */
export type Value<T> = Literal<T> | Binding

const BindingObject = z.strictObject({
  kind: z.literal('binding'),
  expression: Expression
})
export const Binding: z.ZodType<Binding> = BindingObject

/** The schema of `Value<T>` for a literal schema. */
export function valueOf<T>(literal: z.ZodType<T>): z.ZodType<Value<T>> {
  return z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('literal'), value: literal }),
    BindingObject
  ]) as z.ZodType<Value<T>>
}

export const isBinding = (value: Value<unknown>): value is Binding => value.kind === 'binding'
export const literal = <T>(value: T): Literal<T> => ({ kind: 'literal', value })
export const binding = (expression: Expression): Binding => ({ kind: 'binding', expression })

/** The most characters one text holds in one language. */
export const MAX_TEXT = 10_000

/**
 * Text per language (decision 0015): `{ nl: 'Welkom', en: 'Welcome' }`. One structure, text per language: the tree
 * is shared by every language and only its texts differ. A language without its text falls back to the site's default
 * language, which `validateTree` requires when it is told the site's languages.
 */
export type Translated = Record<LanguageCode, string>

export const Translated: z.ZodType<Translated> = z.record(LanguageCode, z.string().max(MAX_TEXT))
  .refine(text => Object.keys(text).length > 0, 'A text needs at least one language')

/** The text in `language`, falling back to `fallback` (the site's default language), else ''. */
export function textIn(text: Translated, language: LanguageCode, fallback?: LanguageCode): string {
  return text[language] ?? (fallback ? text[fallback] : undefined) ?? ''
}

/** Plain JSON, as a component property's literal holds it before its type is known. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/**
 * A link a component property or a binding gives (the shape of SHADE's link fields, core's `LinkValue`):
 * - `entry`: an entry with an address, by collection and id, resolved when rendered (it survives slug changes);
 * - `url`: a URL that passes the `href` scheme allow-list.
 */
export type LinkLiteral
  = | { kind: 'entry', collection: string, id: string, anchor?: string | undefined, newTab?: boolean | undefined }
    | { kind: 'url', url: string, newTab?: boolean | undefined }

/** An image from the media library, by id (core's `ImageValue`). */
export interface ImageLiteral {
  mediaId: string
}

export const LinkLiteral: z.ZodType<LinkLiteral> = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('entry'),
    collection: z.string().max(64).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/),
    id: z.uuid(),
    anchor: z.string().max(64).regex(/^[A-Za-z][\w-]*$/).optional(),
    newTab: z.boolean().optional()
  }),
  z.strictObject({
    kind: z.literal('url'),
    url: z.string().superRefine((url, context) => {
      const problem = urlProblem(url, LINK_SCHEMES)
      if (problem) context.addIssue({ code: 'custom', message: problem })
    }),
    newTab: z.boolean().optional()
  })
])

export const ImageLiteral: z.ZodType<ImageLiteral> = z.strictObject({ mediaId: z.uuid() })

/** A data source's name, as core's data sources name them (decision 0013): `collection:posts`, `commerce.products`. */
export const SourceName = z.string().max(100).regex(/^(collection:[a-z][a-z0-9-]*|[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*)$/)
