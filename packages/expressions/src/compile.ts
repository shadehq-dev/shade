import { readExpression, type BinaryOperator, type Expression } from './ast.ts'
import { ExpressionError } from './errors.ts'
import { findFunction } from './functions.ts'
import { IDENTIFIER, JS_RESERVED } from './names.ts'
import { LINK_SCHEMES, MEDIA_SCHEMES, NEVER_SCHEMES, SCHEME_NAME, WEB_SCHEMES } from './urls.ts'

/*
 * Compiling an expression to template code, for renderers that write native templates (Astro and JSX, Vue, Svelte)
 * rather than interpreting at render time, so a client island's state stays reactive the framework's own way.
 *
 * The code is one JavaScript expression that calls the runtime (runtime.ts, `createRuntime`) for every field read,
 * operator and function, exactly as the interpreter does, so compiled and interpreted expressions agree. Only `&&`,
 * `||`, `??`, `!` and the ternary are written natively, around `test`, which keeps their short-circuiting. The code
 * holds nothing an expression wrote except names that passed `IDENTIFIER` and text literals escaped to
 * `\uXXXX` for every character but letters, digits and spaces, so it never holds a quote, a brace, a `<` or a line
 * break of the data's: it can stand in a Vue attribute, a JSX expression or a Svelte tag as it is. Texts it gives are
 * escaped by the framework where they are shown (`{…}`, `{{ … }}`), never put in as HTML.
 *
 * Escaping does not make a URL safe: `href="javascript:…"` is escaped and still runs. So `compileTemplate` wraps every
 * URL attribute in the runtime's `url` (`fx_.url(…, ['https'])`), which checks the scheme allow-list when the value is
 * known, in the browser too; and it refuses the attributes no expression may set at all (`style`, `srcdoc`,
 * `formaction`, `srcset`, `on…`).
 */

export type CompileTarget = 'jsx' | 'vue' | 'svelte'

export interface CompileOptions {
  /**
   * The identifier the runtime is bound to in the template's scope. Default `fx_`: not a name the tree allows (no
   * underscore), not a Svelte store (`$…`), and proxied by Vue (no leading `_` or `$`).
   */
  runtime?: string
  /**
   * The identifier each root is bound to in the template's scope, when it isn't its own name (`{ state: 'islandState' }`).
   * A root without an entry is used by its own name.
   */
  names?: Readonly<Record<string, string>>
}

const JS_IDENTIFIER = /^[A-Za-z_$][\w$]{0,63}$/

function identifier(name: string, what: string): string {
  if (!JS_IDENTIFIER.test(name) || JS_RESERVED.has(name)) throw new ExpressionError('compile', `${name} can't be used as ${what} in template code`)
  return name
}

/** A text as a JavaScript string literal with every character but letters, digits and spaces escaped. */
export function jsString(text: string): string {
  let out = '\''
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    out += /[A-Za-z0-9 ]/.test(char) ? char : `\\u${text.charCodeAt(index).toString(16).padStart(4, '0')}`
  }
  return `${out}'`
}

const RUNTIME: Record<Exclude<BinaryOperator, '&&' | '||' | '??'>, string> = {
  '==': 'eq',
  '!=': 'ne',
  '<': 'lt',
  '<=': 'le',
  '>': 'gt',
  '>=': 'ge',
  '+': 'add',
  '-': 'sub',
  '*': 'mul',
  '/': 'div',
  '%': 'mod'
}

/**
 * The template code for `expression` (checked first with `readExpression`; a malformed one, an unknown function or a
 * root that can't be a JavaScript name throws `ExpressionError`). One JavaScript expression, the same for every
 * target: what differs is only where it stands (see `compileTemplate`).
 */
export function compileExpression(expression: unknown, options: CompileOptions = {}): string {
  const read = readExpression(expression)
  if (!read.ok) throw new ExpressionError('structure', read.issues[0]!.message, read.issues[0]!.path)
  const fx = identifier(options.runtime ?? 'fx_', 'the runtime')
  const names = options.names ?? {}

  const code = (node: Expression): string => {
    switch (node.type) {
      case 'literal': {
        const value = node.value
        if (typeof value === 'string') return jsString(value)
        if (typeof value === 'number') return value < 0 ? `(${String(value)})` : String(value)
        return String(value)
      }
      case 'path': {
        if (!IDENTIFIER.test(node.root)) throw new ExpressionError('compile', `${node.root} is not a name`)
        const bound = Object.hasOwn(names, node.root) ? names[node.root]! : node.root
        if (bound === fx) throw new ExpressionError('compile', `${node.root} would be the runtime's name`)
        return `${fx}.path(${jsString(node.root)}, ${identifier(bound, `the name of ${node.root}`)}${node.keys.map(key => `, ${jsString(key)}`).join('')})`
      }
      case 'member':
        return `${fx}.get(${code(node.object)}${node.keys.map(key => `, ${jsString(key)}`).join('')})`
      case 'unary':
        return node.operator === '!' ? `(!${fx}.test(${code(node.operand)}))` : `${fx}.neg(${code(node.operand)})`
      case 'binary':
        switch (node.operator) {
          case '&&':
          case '||':
            return `(${fx}.test(${code(node.left)}) ${node.operator} ${fx}.test(${code(node.right)}))`
          case '??':
            return `(${code(node.left)} ?? ${code(node.right)})`
          default:
            return `${fx}.${RUNTIME[node.operator]}(${code(node.left)}, ${code(node.right)})`
        }
      case 'conditional':
        return `(${fx}.test(${code(node.test)}) ? ${code(node.then)} : ${code(node.else)})`
      case 'call':
        if (!findFunction(node.name)) throw new ExpressionError('unknown-function', `${node.name} is not an approved function`)
        return `${fx}.call(${jsString(node.name)}${node.args.map(arg => `, ${code(arg)}`).join('')})`
    }
  }
  return code(read.expression)
}

/**
 * What a compiled expression stands for in a template: shown text, or an attribute's value. For a URL attribute,
 * `schemes` is its allow-list (default: `URL_ATTRIBUTES`' for that name).
 */
export type TemplatePlace = { kind: 'text' } | { kind: 'attribute', name: string, schemes?: readonly string[] }

const ATTRIBUTE = /^[a-z][a-z0-9-]{0,63}$/

/**
 * Attributes that hold a URL, with the schemes they allow unless the place says otherwise: links the links' schemes,
 * a quotation's source the web's, everything the browser fetches or submits to https only (besides the site). Every URL
 * attribute the tree allows asks for the same schemes (`@shadestack/tree`'s `urls.test.ts` holds them in step).
 */
export const URL_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  href: LINK_SCHEMES,
  cite: WEB_SCHEMES,
  action: MEDIA_SCHEMES,
  src: MEDIA_SCHEMES,
  poster: MEDIA_SCHEMES,
  data: MEDIA_SCHEMES,
  background: MEDIA_SCHEMES,
  longdesc: MEDIA_SCHEMES,
  manifest: MEDIA_SCHEMES,
  ping: MEDIA_SCHEMES,
  codebase: MEDIA_SCHEMES,
  classid: MEDIA_SCHEMES,
  archive: MEDIA_SCHEMES,
  icon: MEDIA_SCHEMES,
  lowsrc: MEDIA_SCHEMES,
  dynsrc: MEDIA_SCHEMES,
  profile: MEDIA_SCHEMES,
  usemap: MEDIA_SCHEMES,
  itemid: MEDIA_SCHEMES,
  itemtype: MEDIA_SCHEMES
}

/**
 * Attributes no expression sets, whatever is in them: CSS (`style`), a document (`srcdoc`), a form's target
 * (`formaction`), several URLs at once (`srcset`, `imagesrcset`: the renderers write them from the media library), a
 * page refresh (`http-equiv`), and what the tree never lets a binding set either: names that clobber the DOM (`id`,
 * `name`), where a link opens and what it is to the page (`target`, `rel`) and a role. `on…` attributes are refused
 * besides.
 */
export const UNBINDABLE_ATTRIBUTES: ReadonlySet<string> = new Set([
  'style', 'srcdoc', 'formaction', 'srcset', 'imagesrcset', 'http-equiv', 'id', 'name', 'target', 'rel', 'role'
])

/**
 * The expression where it stands in a template of `target`, escaped by the framework: text as `{…}` (JSX, Astro,
 * Svelte) or `{{ … }}` (Vue), an attribute as `name={…}` or `:name="…"`. Never as HTML (`set:html`, `v-html`,
 * `{@html}`). A URL attribute (`URL_ATTRIBUTES`) is wrapped in the runtime's `url` with its schemes. Event handler
 * attributes (`on…`) are refused: events are data on the tree, run by the islands' runtime; so are
 * `UNBINDABLE_ATTRIBUTES`.
 */
export function compileTemplate(expression: unknown, target: CompileTarget, place: TemplatePlace, options: CompileOptions = {}): string {
  let code = compileExpression(expression, options)
  if (place.kind === 'text') return target === 'vue' ? `{{ ${code} }}` : `{${code}}`
  const name = place.name
  if (typeof name !== 'string' || !ATTRIBUTE.test(name) || /^on/i.test(name) || UNBINDABLE_ATTRIBUTES.has(name)) throw new ExpressionError('compile', `${String(name).slice(0, 64)} can't be bound`)
  const schemes = place.schemes ?? (Object.hasOwn(URL_ATTRIBUTES, name) ? URL_ATTRIBUTES[name] : undefined)
  if (schemes) {
    if (!Array.isArray(schemes) || schemes.some(scheme => typeof scheme !== 'string' || !SCHEME_NAME.test(scheme) || NEVER_SCHEMES.has(scheme))) {
      throw new ExpressionError('compile', `${name}'s schemes are a list of allowed schemes such as https`)
    }
    const fx = identifier(options.runtime ?? 'fx_', 'the runtime')
    code = `${fx}.url(${code}, [${schemes.map(jsString).join(', ')}])`
  }
  return target === 'vue' ? `:${name}="${code}"` : `${name}={${code}}`
}
