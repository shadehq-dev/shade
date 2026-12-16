/*
 * The personal-data index's front door (RS5g, decision 0019's questions 3 and 4): the keyed-hash index of every
 * personal field value, written and read here, and the parts that hold personal values in declared fields.
 */

export {
  clearPersonalData,
  deletePersonalData,
  eraseLocatedPersonalData,
  locatePersonalData,
  normalisePersonalValue,
  personalDataHash,
  personalDataOf,
  personalDataOfEntities,
  personalDataOfRow,
  personalDataPartNames,
  personalDataParts,
  registerPersonalDataPart,
  unregisterPersonalDataPart,
  writePersonalData,
  type PersonalDataInput,
  type PersonalDataPart,
  type PersonalDataRow,
  type PersonalDataState
} from './personal-data.ts'
