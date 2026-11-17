// Privacy's front door for other parts' server code (decision 0004): each part registers what it keeps about people.
export { mentionsAddress } from './mentions.ts'
export { eraseAccountData, isAccount, registerAccountData, registerAccountDirectory, registerAccountTable, registerContactDirectory, registerContactTable, registerPersonalData, type AccountDataSource, type AccountDirectory, type ContactDirectory, type PersonalDataSource } from './privacy.ts'
