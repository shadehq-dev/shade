// @ts-check
/*
 * Node module hooks for installed plugin packages (plugin-modules.ts registers them). A package's plugin.mjs imports
 * the SDK, zod and drizzle without bundling them; these imports resolve to the API's own copies (src/shared-modules,
 * dist/shared-modules in the built API), so permissions, blocks and tables are the instance's own and not a second
 * copy. Only for files under the packages' folders: everything else resolves as usual.
 *
 * The SDK's entries for tests only (`testing`, `test-database`, decision 0011) never load for a package: they make what
 * only SHADE makes on an instance (a visitor route's context, a plugin's context). `shade-plugin build` and the install
 * refuse a package that names them; this refuses the import however it is written (a name put together at run time,
 * or a path to the file built from a shared module's address).
 */

/** The SDK's entries for tests only, with or without a file extension. */
const TEST_ENTRY = /^@shadestack\/plugin-sdk\/(?:testing|test-database)(?:\.[cm]?[jt]s)?$/
/** The files of those entries, however a package reaches them (by name, or a path built from a module's address). */
const TEST_FILE = /\/plugin-sdk\/(?:testing|test-database)\.[cm]?[jt]s$/

/** @type {Record<string, string>} specifier → URL of the API's shared module */
let shared = {}
/** @type {string[]} file URLs of the folders packages are unpacked into, ending in / */
let roots = []

/** @param {{ shared: Record<string, string>, roots: string[] }} data */
export async function initialize(data) {
  shared = data.shared
  roots = data.roots
}

/**
 * @param {string} specifier
 * @param {{ parentURL?: string }} context
 * @param {(specifier: string, context: object) => Promise<{ url: string }>} nextResolve
 */
export async function resolve(specifier, context, nextResolve) {
  const parent = context.parentURL
  const fromPackage = Boolean(parent && roots.some(root => parent.startsWith(root)))
  if (fromPackage && TEST_ENTRY.test(specifier)) {
    throw new Error(`An installed plugin package may not import ${specifier}: the SDK's testing entries are for tests only`)
  }
  if (fromPackage && Object.hasOwn(shared, specifier)) {
    return { url: shared[specifier], shortCircuit: true }
  }
  const resolved = await nextResolve(specifier, context)
  if (fromPackage && TEST_FILE.test(new URL(resolved.url).pathname)) {
    throw new Error(`An installed plugin package may not import ${specifier}: the SDK's testing entries are for tests only`)
  }
  return resolved
}
