import { defineEntity, validateEntities, type EntityField } from '../../../../kernel/entities/index.ts'
import { db } from './data.ts'
import { recordService, registerEntityService } from '../../../../modules/content/entries/server/index.ts'
import { fiscalRecords } from './fiscal-records.sql.ts'

/*
 * The fiscal records as a record entity (RS5i, gap G3): declared on the existing hand-written table — no column
 * changes, so `pnpm db:generate` writes nothing — and served read-only by the generated record service at
 * `/api/fiscal-records`: its generated list with `search` over the number, the kind and the rest. A fiscal record is
 * written once by the module that issued it and only retention deletes it (decision 0002 point 21.9), so the
 * declaration serves `read` only: no write route exists for it. The document itself (`body`) is no field: it is a
 * module's file, read through `fiscalRecordFile`.
 *
 * Reading them is the team's (the People screen's permission `private.read`, admin-only, never a token).
 */

export const fiscalRecordsEntity = defineEntity({
  name: 'fiscal-records',
  module: 'business',
  label: { singular: 'Fiscal record', plural: 'Fiscal records' },
  behaviour: 'record',
  fields: [
    { kind: 'text', name: 'owner', label: 'Issued by' },
    { kind: 'text', name: 'series', label: 'Series' },
    { kind: 'text', name: 'kind', label: 'Kind' },
    { kind: 'text', name: 'number', label: 'Number' },
    { kind: 'text', name: 'country', label: 'Country' },
    { kind: 'date', name: 'issuedAt', label: 'Issued at', time: true },
    { kind: 'date', name: 'keptUntil', label: 'Kept until', time: true },
    { kind: 'text', name: 'contact', label: 'Issued to', refersTo: 'contacts' },
    { kind: 'text', name: 'contentType', label: 'Content type' },
    { kind: 'number', name: 'size', label: 'Size' },
    { kind: 'text', name: 'sha256', label: 'SHA-256' }
  ] as unknown as EntityField[],
  permissions: { read: 'private.read', create: 'private.read', update: 'private.read', delete: 'private.read' },
  routes: { path: 'fiscal-records', verbs: ['read'] }
})

validateEntities([fiscalRecordsEntity])

registerEntityService(fiscalRecordsEntity, recordService(fiscalRecordsEntity, { table: fiscalRecords, handle: db }))
