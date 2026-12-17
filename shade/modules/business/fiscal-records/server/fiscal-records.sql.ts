import { customType, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../../kernel/db/columns.ts'
import { contacts } from '../../../../modules/contacts/contacts/server/index.ts'

/** Bytes as Postgres keeps them (`bytea`); the driver gives a Buffer, the service a Uint8Array. */
const bytea = customType<{ data: Uint8Array, driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: value => Buffer.from(value.buffer, value.byteOffset, value.byteLength),
  fromDriver: value => new Uint8Array(value)
})

/*
 * Fiscal records (decision 0002 point 21.9): documents a business issued and must keep by law, such as invoices and
 * credit invoices. Each has its number from numbering (point 7.7), its document as issued and the date the law keeps
 * it until. A row is written once and never changed: nothing updates it, and only retention deletes it, once its date
 * has passed. Not a module's private file, so neither a module's own retention nor its uninstalling reaches it.
 */
export const fiscalRecords = pgTable('fiscal_records', {
  id: id(),
  /** The module that issued it. */
  owner: text('owner').notNull(),
  /** Its numbering series within the owner (`invoices`). */
  series: text('series').notNull(),
  /** What it is, in the owner's words (`invoice`, `credit`). */
  kind: text('kind').notNull(),
  number: text('number').notNull(),
  /** The country whose rules made it (`NL` while `country-nl` is on, `EU` under the defaults; decision 0019 point 2.5). */
  country: text('country').notNull().default('EU'),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
  /** Kept by law until then: 1 January of the eighth year after the year it was issued, in the site's time zone. */
  keptUntil: timestamp('kept_until', { withTimezone: true }).notNull(),
  /** Whom it was issued to, when a person: their contact stays while the record does (on delete restrict). */
  contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'restrict' }),
  contentType: text('content_type').notNull(),
  size: integer('size').notNull(),
  /** The document's SHA-256, hex: proof it is the one issued. */
  sha256: text('sha256').notNull(),
  body: bytea('body').notNull(),
  createdAt: createdAt()
}, t => [
  uniqueIndex('fiscal_records_number_idx').on(t.owner, t.series, t.number),
  index('fiscal_records_kept_until_idx').on(t.keptUntil),
  index('fiscal_records_contact_id_idx').on(t.contactId)
])
