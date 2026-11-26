// Privacy's front door for other parts' server code (decision 0003): each part registers what it keeps about people.
export { mentionsAddress } from './mentions.ts'
export { accountIdsOf, eraseAccountData, isAccount, isAccountTable, registerAccountData, registerAccountDirectory, registerAccountTable, registerContactDirectory, registerContactTable, registerCoveredAccountTables, registerOrganisationTable, registerPersonalData } from './privacy.ts'
