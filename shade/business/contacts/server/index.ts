// The contacts part's front door for other parts' server code (decision 0004): the table plugins' tables refer to
// (`contactReference`, decision 0053 point 6).
export { contacts } from './contacts.sql.ts'
// What the business layer's other parts ask of contacts (the mailing lists, decision 0055 point 7.1).
export { confirmContact, contactEmail, contactIdOf, contactIdsByEmail, findOrAddContact, findOrAddContacts } from './contacts.ts'
