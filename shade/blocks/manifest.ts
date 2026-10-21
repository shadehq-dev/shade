import { namespaceProblem, repeatProblems } from '../kernel/plugins/names'
import { registerManifestPart } from '../kernel/plugins/manifest-parts'
import type { BlockDefinition } from './define'
import { getBlock, registerBlock, setRuntimeBlocks, unregisterBlock } from './registry'

declare module '../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    blocks?: {
      /** Block definitions; types must be `<name>.<block>`. Untrusted plugins: only blocks built from existing blocks. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      definitions: BlockDefinition<any, any>[]
    }
  }
}

/** The block types registered through plugins, so a new load can forget them. */
let registered: string[] = []

registerManifestPart({
  key: 'blocks',
  validate: (plugin, problems) => {
    for (const block of plugin.blocks?.definitions ?? []) {
      const problem = namespaceProblem(plugin.name, 'block type', block.type, 'dot')
      if (problem) problems.push(problem)
      // Untrusted plugins (decision 0007): no components of their own.
      if (plugin.sandbox && !block.template) problems.push(`block "${block.type}" must be built from existing blocks`)
    }
    problems.push(...repeatProblems('block type', (plugin.blocks?.definitions ?? []).map(block => block.type)))
  },
  // A type registered through this feature part earlier is the catalog loading again, not a clash.
  conflicts: plugin => (plugin.blocks?.definitions ?? []).filter(block => getBlock(block.type) && !registered.includes(block.type)).map(block => `block type "${block.type}" is already registered`),
  reset: () => {
    for (const type of registered) unregisterBlock(type)
    registered = []
  },
  register: (plugin) => {
    for (const block of plugin.blocks?.definitions ?? []) {
      registerBlock(block)
      registered.push(block.type)
    }
  },
  // Kept registered while an untrusted plugin is off, like other plugins' blocks, so pages holding them stay valid.
  untrusted: plugins => setRuntimeBlocks(plugins.flatMap(plugin => plugin.blocks?.definitions ?? []))
})
