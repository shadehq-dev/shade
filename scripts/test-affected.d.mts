/** The root package's name, which pnpm's filter selects when a file outside every package changed. */
export const ROOT_PACKAGE: 'shade'
/** The options of `pnpm test:affected`: the script to run and the git ref to compare with. */
export function affectedOptions(args: readonly string[]): { base: string, script: 'test' | 'typecheck' }
/** pnpm's arguments: the full run when the root changed, else the changed packages and their dependents. */
export function affectedCommand(options: { base: string, script: 'test' | 'typecheck', rootChanged: boolean }): string[]
