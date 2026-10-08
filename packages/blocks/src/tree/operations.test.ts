import { describe, it } from 'vitest'

describe('findBlock', () => {
  it.todo('finds a top-level block with parent null and its index')
  it.todo('finds a nested block with its parent and full path')
  it.todo('returns null for an unknown id')
})

// canContain is tested with validateBlockTree in ../validate.test.ts (they share the nesting rules).

describe('insertBlock', () => {
  it.todo('inserts at the top level at the given index')
  it.todo('inserts into a container')
  it.todo('clamps the index to the list length')
  it.todo('throws when the parent does not exist')
  it.todo('throws when nesting rules forbid the placement')
  it.todo('throws when the parent is at maxChildren')
  it.todo('throws when an id in the inserted node already exists')
  it.todo('does not mutate the input tree')
})

describe('moveBlock', () => {
  it.todo('reorders within the same parent (index after removal)')
  it.todo('moves a block into another container')
  it.todo('moves a nested block to the top level')
  it.todo('returns the same tree reference when the position does not change')
  it.todo('throws when moving a block into itself or a descendant')
  it.todo('throws when the old parent would drop below minChildren')
  it.todo('throws when the destination refuses the block type')
  it.todo('does not mutate the input tree')
})

describe('removeBlock', () => {
  it.todo('removes a block and its subtree')
  it.todo('throws for an unknown id')
  it.todo('throws when the parent would drop below minChildren')
  it.todo('does not mutate the input tree')
})

describe('duplicateBlock', () => {
  it.todo('inserts the copy directly after the original')
  it.todo('regenerates every id in the copied subtree')
  it.todo('deep-clones props (editing the copy does not affect the original)')
  it.todo('returns the id of the copy')
  it.todo('throws when the parent is at maxChildren')
})

describe('updateBlock', () => {
  it.todo('merges props shallowly')
  it.todo('sets the variant')
  it.todo('throws for an unknown id')
  it.todo('does not mutate the input tree')
})
