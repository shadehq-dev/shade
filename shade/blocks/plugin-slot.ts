import { registerPluginSlot } from '../platform/plugins/slots'
import type { BlockDefinition } from './define'
import { getBlock, registerBlock, setRuntimeBlocks } from './registry'

declare module '../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    blocks?: {
      /** Block definitions; types must be `<name>.<block>`. Uploaded plugins: only blocks built from existing blocks. */
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      definitions: BlockDefinition<any, any>[]
    }
  }
}

registerPluginSlot({
  key: 'blocks',
  validate: (plugin, problems) => {
    for (const block of plugin.blocks?.definitions ?? []) {
      if (!block.type.startsWith(`${plugin.name}.`)) problems.push(`block type "${block.type}" must start with "${plugin.name}."`)
      // Uploaded plugins (decision 0040): no components of their own.
      if (plugin.sandbox && !block.template) problems.push(`block "${block.type}" must be built from existing blocks`)
    }
  },
  conflicts: plugin => (plugin.blocks?.definitions ?? []).filter(block => getBlock(block.type)).map(block => `block type "${block.type}" is already registered`),
  register: (plugin) => {
    for (const block of plugin.blocks?.definitions ?? []) registerBlock(block)
  },
  // Kept registered while an uploaded plugin is off, like a built-in plugin's blocks, so pages holding them stay valid.
  uploaded: plugins => setRuntimeBlocks(plugins.flatMap(plugin => plugin.blocks?.definitions ?? []))
})
