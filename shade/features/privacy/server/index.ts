// Privacy's front door for other parts' server code (decision 0004): each part registers what it keeps about people.
export { mentionsAddress } from './mentions.ts'
export { accountIdsOf, coveredAccountTables, eraseAccountData, isAccount, isAccountTable, registerAccountData, registerAccountDirectory, registerAccountTable, registerCoveredAccountTables, registerPersonalData, type AccountDataSource, type AccountDirectory, type PersonalDataSource } from './privacy.ts'
