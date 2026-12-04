// Fiscal records' front door for other parts' server code (decision 0003, decision 0002 point 21.9): the table modules'
// tables refer to (`fiscalRecordReference`), and issuing and reading a record.
export { fiscalRecords } from './fiscal-records.sql.ts'
export { fiscalRecordFile, issueFiscalRecord, type FiscalRecordFile, type IssuedFiscalRecord, type IssueFiscalRecordInput } from './fiscal-records.ts'
