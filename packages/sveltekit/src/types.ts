import type { ResolvedCode } from '@shadestack/render/island'
import type { Component } from 'svelte'

/**
 * The frontend's code components (decision 0021), by name: the same names the page gives `resolvePage` as
 * `codeComponents`. Each is the frontend's own Svelte component, given `node` (its properties and its slots' content,
 * which it renders with `ShadeNode`).
 */
export type CodeComponents = Readonly<Record<string, Component<{ node: ResolvedCode }>>>

/** The context key `ShadeTree` gives its code components under, for every `ShadeNode` below it. */
export const CODE_CONTEXT = Symbol('shade:code')
