/**
 * The contents of a `#build/*.mjs` template that gathers one file of every core feature's admin part (`nav.ts`,
 * `inbox.ts`, `entry-editor.ts`) into one exported list: each file's default export, spread, every item marked with
 * the feature it belongs to, so the admin hides it while that feature is switched off.
 */
export function gatheredList(name: string, files: readonly { file: string, feature: string }[]): string {
  return [
    ...files.map(({ file }, index) => `import ${name}${index} from ${JSON.stringify(file.replaceAll('\\', '/'))}`),
    `export const ${name} = [${files.map(({ feature }, index) => `...${name}${index}.map(item => ({ ...item, feature: ${JSON.stringify(feature)} }))`).join(', ')}]`,
    ''
  ].join('\n')
}
