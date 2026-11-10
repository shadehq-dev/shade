/**
 * `@shadestack/styles`: the website editor's styles (decision 0015, editor plan B3). Framework-free, with no
 * dependencies. Styles live beside the node trees (`@shadestack/tree`), keyed by class id and node id.
 *
 * - **The model** (`model.ts`): classes and local styles, each with rules per breakpoint or container query, state
 *   and pseudo-element; variables in collections with light and dark modes; breakpoints from a chosen base.
 * - **Values** (`values.ts`): typed CSS values, never free text; **properties** (`properties.ts`): the allow-list of
 *   CSS properties and what each takes.
 * - `validateStyles`: the gate before styles are stored; `compileStyles`: one ordered, minified CSS file at publish.
 * - **The cascade** (`cascade.ts`): the one order rules are written and read in; **origins** (`origin.ts`): where a
 *   value comes from, for the editor's indicators.
 * - **The theme** (`theme.ts`): a theme's tokens as the default variables, and as CSS (`themeToCss`, `fontFacesCss`).
 * - **Contrast** (`contrast.ts`): WCAG contrast of two colours in every mode, for the accessibility checker (B6).
 * - **References** (`references.ts`): what the styles and the trees disagree on.
 *
 * Renderers (B4) write an element's class ids in its `class` attribute, and `data-shade-style="<tree id>:<node id>"`
 * (`localStyleKey`) on a node with local styles (`LOCAL_STYLE_ATTRIBUTE`). Their own classes and custom properties
 * start with `shade-` (`RESERVED_CLASS_PREFIXES`), which styles never define.
 */
export * from './names.ts'
export * from './limits.ts'
export * from './json-guard.ts'
export * from './values.ts'
export * from './model.ts'
export * from './properties.ts'
export * from './validate.ts'
export * from './serialize.ts'
export * from './cascade.ts'
export * from './variables.ts'
export * from './compile.ts'
export * from './origin.ts'
export * from './theme.ts'
export * from './contrast.ts'
export * from './references.ts'
