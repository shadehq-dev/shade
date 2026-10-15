// @ts-check
/*
 * Node module hooks for installed plugin packages (plugin-modules.ts registers them). A package's plugin.mjs imports
 * the SDK, zod and drizzle without bundling them; these imports resolve to the API's own copies (src/shared-modules,
 * dist/shared-modules in the built API), so permissions, blocks and tables are the instance's own and not a second
 * copy. Only for files under the packages' folders: everything else resolves as usual.
 */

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
  if (parent && Object.hasOwn(shared, specifier) && roots.some(root => parent.startsWith(root))) {
    return { url: shared[specifier], shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
