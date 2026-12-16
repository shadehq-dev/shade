/*
 * The references part's front door (decision 0003; the index since RS5f, amending decision 0008 point 9): who uses
 * what, answered by the parts that know, and the references index they write and read.
 */
export {
  deleteReferences,
  findMediaUsers,
  hasContent,
  referenceSources,
  referrersOf,
  registerContentCheck,
  registerMediaUsers,
  unreferencedOf,
  writeReferences,
  type MediaUser,
  type ReferenceInput,
  type ReferenceRow,
  type ReferenceState
} from './references.ts'
