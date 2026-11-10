/**
 * `@shadestack/expressions/evaluation`: what evaluating an expression needs, and nothing else: the interpreter, the
 * runtime, its errors and the URL allow-lists. It is the entry a browser loads (the rendering core's client islands,
 * decision 0017; `@shadestack/tree`'s HTML allow-list reads its URLs from here too), so it carries neither the type
 * checker, the compilers nor the formula grammar.
 */
export { evaluate, type ScopeValues } from './evaluate.ts'
export { createRuntime, type Runtime, type RuntimeContext } from './runtime.ts'
export { ExpressionError, type ExpressionErrorCode } from './errors.ts'
export * from './urls.ts'
export { isRecord, type PlainValue } from './values.ts'
export type { Expression } from './ast.ts'
