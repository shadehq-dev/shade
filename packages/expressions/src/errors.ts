/**
 * Why an expression could not be evaluated (or compiled): never a silent fallback. `path` points at the part of the
 * expression that failed (`args.0`, '' for its top), when the interpreter knows it; the formula bar maps it back to the
 * formula's text (`parseFormula`'s and `formatFormula`'s spans). Renderers report it (the error log, decision 0019)
 * and show nothing in its place.
 */
export class ExpressionError extends Error {
  override readonly name = 'ExpressionError'
  readonly code: ExpressionErrorCode
  readonly path: string

  constructor(code: ExpressionErrorCode, message: string, path = '') {
    super(message)
    this.code = code
    this.path = path
  }

  /** The same error, pointing at `path` unless it already points deeper. */
  at(path: string): ExpressionError {
    if (this.path) return this
    return new ExpressionError(this.code, this.message, path)
  }
}

export type ExpressionErrorCode
  = | 'structure' // not a well-formed expression (`readExpression`)
    | 'unknown-name' // a root that the values don't hold
    | 'unknown-function'
    | 'arguments' // the wrong number of arguments, or one the function doesn't take
    | 'empty' // nothing where a value is needed
    | 'type' // a value of the wrong type for an operator or a function
    | 'data' // a value that isn't plain data (a function, a class instance, a prototype)
    | 'range' // a number out of range, a division by zero, a result too long
    | 'translation' // a translation key the site doesn't have
    | 'context' // a locale or time zone that doesn't exist
    | 'url' // a URL refused by the scheme allow-list (the runtime's `url`)
    | 'compile' // a name compiled code can't use
