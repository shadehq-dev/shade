import type { ResolvedCode } from '@shadestack/render'

/** What a code component gets (decision 0021): its node, the code components (for its slots) and the page's context. */
export interface CodeComponentProps<Context = unknown> {
  node: ResolvedCode
  code: CodeComponents
  context: Context
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AstroComponent = (props: any) => any

/** The frontend's code components, by name: the same names the page gives `resolvePage` as `codeComponents`. */
export type CodeComponents = Readonly<Record<string, AstroComponent>>
