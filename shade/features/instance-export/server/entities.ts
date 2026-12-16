import { getTableColumns } from 'drizzle-orm'
import * as z from 'zod'
import { entityColumnsOf, entityDataOf } from '../../../modules/content/entries/server/index.ts'
import type { EntityDeclaration, EntityExport, PersonalDataKind } from '../../../kernel/entities/index.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import type { InstanceExportPersonalFile } from '../shared/instance-export.ts'
import { db } from './data.ts'

/*
 * Each entity of an instance's export, from its declaration (RS5d): one readable file per entity,
 * `entities/<module>/<entity>.ndjson`, one row a line — its id, its `data` with the fields in declaration order and a
 * reference by id, and its times and who made it. The rows are read a page at a time by keyset, as the entity's own
 * module (the access the module registered with its own `own(...)`), in the export's snapshot. A content export holds
 * only the entities that hold no personal data (no field marked `personal`): it holds no person. The import reads
 * the same files back.
 */

/** The export file of one entity: `entities/<module>/<entity>.ndjson`. */
export const entityFilePath = (entity: Pick<EntityDeclaration, 'module' | 'name'>): string => `entities/${entity.module}/${entity.name}.ndjson`

/** Every field of `fields`, and of their groups and repeaters (whose nested fields sit under `fields`). */
function* allFields(fields: readonly { name: string, personal?: PersonalDataKind, fields?: unknown }[], path: string[] = []): Generator<{ name: string, kind: PersonalDataKind }> {
  for (const field of fields) {
    if (field.personal) yield { name: [...path, field.name].join('.'), kind: field.personal }
    const nested = field.fields
    if (Array.isArray(nested)) yield* allFields(nested as never, [...path, field.name])
  }
}

/** Whether the entity holds personal data: marked `personal` as a whole, or any field marked `personal` (a content export leaves it out). */
export const holdsPersonalData = (entity: EntityDeclaration): boolean => entity.personal === true || [...allFields(entity.fields as never)].length > 0

/** The manifest's personal marks: one entry per entity file that holds personal data, its fields in declaration order. */
export function personalFilesOf(entities: readonly EntityExport[]): InstanceExportPersonalFile[] {
  return entities
    .map(({ entity }) => ({ path: entityFilePath(entity), fields: [...allFields(entity.fields as never)] }))
    .filter(file => file.fields.length > 0)
}

/** One line of an entity's file: the row as the export writes it (times null when the table has no such column). */
export interface EntityExportLine {
  id: string
  data: Record<string, unknown>
  createdAt: string | null
  updatedAt: string | null
  createdBy: string | null
  updatedBy: string | null
  deletedAt: string | null
}

/** The entity's lines: one per row, the fields in declaration order, references by id, times in UTC. */
export async function* entityLines(ctx: Pick<ServiceContext, 'db'>, entry: EntityExport): AsyncGenerator<EntityExportLine> {
  const columns = getTableColumns(entry.table)
  const trashed = 'deletedAt' in columns
  for await (const row of entry.access.rows(db(ctx))) {
    yield {
      id: String(row.id),
      data: entityDataOf(entry.entity, row),
      createdAt: 'createdAt' in columns ? toIso(row.createdAt as Date) : null,
      updatedAt: 'updatedAt' in columns ? toIso(row.updatedAt as Date) : null,
      createdBy: (row.createdBy as string | null) ?? null,
      updatedBy: (row.updatedBy as string | null) ?? null,
      deletedAt: trashed ? toIsoOrNull((row.deletedAt as Date | null) ?? null) : null
    }
  }
}

/** One line of an entity's file as the import reads it. */
export const EntityLine = z.object({
  id: z.string(),
  data: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime({ offset: true }).nullable(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  createdBy: z.string().nullable(),
  updatedBy: z.string().nullable(),
  deletedAt: z.iso.datetime({ offset: true }).nullable()
})

/**
 * Writes one entity file's rows into its main table, a page at a time, as the entity's own module, in the import's
 * transaction. The ids are kept as the export wrote them.
 */
export async function importEntityLines(ctx: Pick<ServiceContext, 'db'>, entry: EntityExport, lines: z.infer<typeof EntityLine>[]): Promise<number> {
  const columns = getTableColumns(entry.table)
  const trashed = 'deletedAt' in columns
  const rows = lines.map(line => ({
    ...entityColumnsOf(entry.entity, line.data),
    id: line.id,
    ...('createdAt' in columns && line.createdAt ? { createdAt: new Date(line.createdAt) } : {}),
    ...('updatedAt' in columns && line.updatedAt ? { updatedAt: new Date(line.updatedAt) } : {}),
    ...('createdBy' in columns ? { createdBy: line.createdBy } : {}),
    ...('updatedBy' in columns ? { updatedBy: line.updatedBy } : {}),
    ...(trashed ? { deletedAt: line.deletedAt ? new Date(line.deletedAt) : null } : {})
  }))
  await entry.access.insert(db(ctx), rows)
  return rows.length
}

/** Whether the entity's main table has any row here: the content import takes an empty instance only. */
export async function entityTableEmpty(ctx: Pick<ServiceContext, 'db'>, { table, access }: EntityExport): Promise<boolean> {
  const id = getTableColumns(table).id
  if (!id) return true
  for await (const _row of access.rows(db(ctx))) return false
  return true
}
