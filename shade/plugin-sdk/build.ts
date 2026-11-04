/**
 * `@shadestack/plugin-sdk/build`: builders for what a plugin writes in code for the website editor (review rendering
 * 3): node trees (`@shadestack/tree/build`: `el`, `words`, `show`, `when`, `each`, `slot`, `use`, `on`, formulas) and
 * styles (`@shadestack/styles/build`: `v`, `rem`, `style`, `sides`, `radius`…), as the starter components it gives.
 * `checkComponent` in the testing entry checks what was built, as the editor would.
 */
export * from '@shadestack/tree/build'
export * from '@shadestack/styles/build'
