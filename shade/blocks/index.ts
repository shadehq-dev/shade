import { builtinBlocks } from './definitions'
import { registerBlock } from './registry'

export * from './define'
export * from './definitions'
export * from './registry'
export * from './render'
export * from './theme'
export * from './tree'
export * from './validate'

for (const block of builtinBlocks) registerBlock(block)
