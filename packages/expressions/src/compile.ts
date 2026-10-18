import { readExpression, type BinaryOperator, type Expression } from './ast'
import { ExpressionError } from './errors'
import { findFunction } from './functions'
import { IDENTIFIER, JS_RESERVED } from './names'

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

/** What a compiled expression stands for in a template: shown text, or an attribute's value. */
export type TemplatePlace = { kind: 'text' } | { kind: 'attribute', name: string }

const ATTRIBUTE = /^[a-z][a-z0-9-]{0,63}$/

/**
 * The expression where it stands in a template of `target`, escaped by the framework: text as `{…}` (JSX, Astro,
 * Svelte) or `{{ … }}` (Vue), an attribute as `name={…}` or `:name="…"`. Never as HTML (`set:html`, `v-html`,
 * `{@html}`). Event handler attributes (`on…`) are refused: events are data on the tree, run by the islands' runtime.
 */
export function compileTemplate(expression: unknown, target: CompileTarget, place: TemplatePlace, options: CompileOptions = {}): string {
  const code = compileExpression(expression, options)
  if (place.kind === 'text') return target === 'vue' ? `{{ ${code} }}` : `{${code}}`
  if (!ATTRIBUTE.test(place.name) || /^on/i.test(place.name)) throw new ExpressionError('compile', `${place.name} can't be bound`)
  return target === 'vue' ? `:${place.name}="${code}"` : `${place.name}={${code}}`
}
