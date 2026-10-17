import type { FieldDescriptor } from '../descriptor'

/*
 * The fields of a block type's props, for finding a path inside a block tree (decision 0052). Blocks sit above
 * fields, so the block registry sets the lookup when it loads; until then no block type has fields.
 */
let lookup: (type: string) => readonly FieldDescriptor[] | undefined = () => undefined

export function setBlockFields(fieldsOf: (type: string) => readonly FieldDescriptor[] | undefined): void {
  lookup = fieldsOf
}

export function blockFields(type: string): readonly FieldDescriptor[] | undefined {
  return lookup(type)
}
