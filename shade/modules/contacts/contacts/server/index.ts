// The contacts part's front door for other parts' server code (decision 0003): the table modules' tables refer to
// (`contactReference`, decision 0002 point 24).
export { contacts } from './contacts.sql.ts'
// What the business layer's parts ask of contacts (the mailing lists, decision 0002 point 21.1).
export { confirmContact, contactAddresses, contactEmail, contactIdOf, contactIdsByEmail, findOrAddContact, findOrAddContacts, linkSignedInAccount } from './contacts.ts'
