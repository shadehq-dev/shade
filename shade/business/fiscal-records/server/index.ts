// Fiscal records' front door for other parts' server code (decision 0004, decision 0055 point 7.9): the table plugins'
// tables refer to (`fiscalRecordReference`), and issuing and reading a record.
export { fiscalRecords } from './fiscal-records.sql.ts'
export { FISCAL_RETENTION_YEARS, fiscalRecordFile, issueFiscalRecord, type FiscalRecordFile, type IssuedFiscalRecord, type IssueFiscalRecordInput } from './fiscal-records.ts'
