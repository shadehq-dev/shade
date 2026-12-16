import { asc, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { auditLog } from '../../../../../modules/audit/audit/server/audit.sql.ts'
import { csvCell } from '../../../../../kernel/csv.ts'
import { AUDIT_EXPORT_PAGE, earliestAuditDay, exportLine, writeAuditExport } from '../../../../../modules/audit/audit/server/export.ts'
import { AuditExportQuery, type AuditEntry } from '../../../../../modules/audit/audit/shared/audit.ts'

/*
 * The file of an audit log export (decision 0018 points 12.2 to 12.4): the fields in their order, CSV cells made safe and
 * quoted, NDJSON as stored, and every matching entry read once, oldest first, across keyset pages.
 */

const entry: AuditEntry = {
  id: '00000000-0000-4000-8000-000000000001',
  actorId: null,
  actorName: '=HYPERLINK("x")',
  actorModule: null,
  action: 'team.login-failed',
  targetType: 'user',
  targetId: null,
  summary: 'Failed sign-in, "twice", for a, b',
  meta: { email: '+31@example.com', ipHash: 'abc' },
  via: 'admin',
  createdAt: '2026-11-11T10:00:00.000Z'
}

describe('the export file (decision 0018 point 12)', () => {
  it('makes a cell a spreadsheet would run as a formula start with a quote, and quotes per RFC 4180', () => {
    for (const lead of ['=', '+', '-', '@', '\t', '\r']) expect(csvCell(`${lead}1`).replace(/^"/, '')).toMatch(/^'/)
    expect(csvCell('plain')).toBe('plain')
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('two\nlines')).toBe('"two\nlines"')
  })

  it('writes the fields in the record\'s order, meta as one JSON column, NDJSON as stored', () => {
    expect(exportLine('csv', entry)).toBe(`${[
      entry.id, entry.createdAt, '', '"\'=HYPERLINK(""x"")"', '', 'admin', 'team.login-failed', 'user', '', '"Failed sign-in, ""twice"", for a, b"', '"{""email"":""+31@example.com"",""ipHash"":""abc""}"'
    ].join(',')}\r\n`)
    const line = exportLine('ndjson', entry)
    expect(line.endsWith('\n')).toBe(true)
    expect(Object.keys(JSON.parse(line) as object)).toEqual(['id', 'createdAt', 'actorId', 'actorName', 'actorModule', 'via', 'action', 'targetType', 'targetId', 'summary', 'meta'])
    expect(JSON.parse(line)).toEqual(entry)
  })

  it('takes required days, at most 366 of them, in order', () => {
    expect(AuditExportQuery.safeParse({ from: '2026-01-01', to: '2026-12-31' }).success).toBe(true)
    expect(AuditExportQuery.safeParse({ from: '2024-01-01', to: '2024-12-31' }).success).toBe(true)
    expect(AuditExportQuery.safeParse({ from: '2025-01-01', to: '2026-01-02' }).success).toBe(false)
    expect(AuditExportQuery.safeParse({ from: '2026-02-02', to: '2026-02-01' }).success).toBe(false)
    expect(AuditExportQuery.safeParse({ to: '2026-02-01' }).success).toBe(false)
    expect(AuditExportQuery.safeParse({ from: '2026-02-01', to: '2026-02-01', page: 2 }).success).toBe(false)
  })
})

describe('reading the log for an export (decision 0018 point 12)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const text = async (body: AsyncIterable<Uint8Array>) => {
    let out = ''
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
    for await (const chunk of body) out += decoder.decode(chunk, { stream: true })
    return out
  }

  it('reads every matching entry once, oldest first, across pages, ties broken by id', async () => {
    const count = AUDIT_EXPORT_PAGE * 2 + 3
    // Threes share a time, one microsecond apart, all in the same millisecond: a page ends inside a three, and a cursor
    // kept as a JavaScript date would lose the microseconds.
    const rows = Array.from({ length: count }, (_, index) => ({
      action: index % 7 === 0 ? 'team.login' : 'settings.update',
      targetType: 'user',
      summary: `Entry ${index}`,
      via: 'admin' as const,
      createdAt: sql`'2026-11-10T00:00:00Z'::timestamptz + ${Math.floor(index / 3)} * interval '1 microsecond'`
    }))
    for (let at = 0; at < rows.length; at += 400) await test.owner.insert(auditLog).values(rows.slice(at, at + 400))
    await test.owner.insert(auditLog).values({ action: 'settings.update', targetType: 'user', summary: 'The day after', via: 'admin', createdAt: new Date('2026-11-11T00:00:00Z') })

    const pages: number[] = []
    const ndjson = await text(writeAuditExport(test, { from: '2026-11-10', to: '2026-11-10' }, 'ndjson', entries => pages.push(entries)))
    const lines = ndjson.trimEnd().split('\n').map(line => JSON.parse(line) as AuditEntry)
    expect(pages).toEqual([AUDIT_EXPORT_PAGE, AUDIT_EXPORT_PAGE, 3])
    expect(lines).toHaveLength(count)
    expect(new Set(lines.map(line => line.id)).size).toBe(count)
    const order = await test.owner.select({ id: auditLog.id }).from(auditLog).where(sql`${auditLog.createdAt} < '2026-11-11'`).orderBy(asc(auditLog.createdAt), asc(auditLog.id))
    expect(lines.map(line => line.id)).toEqual(order.map(row => row.id))

    const csv = await text(writeAuditExport(test, { from: '2026-11-10', to: '2026-11-11', action: 'team.login' }, 'csv'))
    expect(csv.startsWith('\uFEFFid,createdAt,actorId,actorName,actorModule,via,action,targetType,targetId,summary,meta\r\n')).toBe(true)
    expect(csv.trimEnd().split('\r\n')).toHaveLength(1 + Math.ceil(count / 7))
    expect(await earliestAuditDay(test)).toBe('2026-11-10')
  })

  it('writes only the CSV header for days with nothing, and nothing for NDJSON', async () => {
    expect(await earliestAuditDay(test)).toBe(null)
    expect(await text(writeAuditExport(test, { from: '2026-11-10', to: '2026-11-10' }, 'csv'))).toBe('\uFEFFid,createdAt,actorId,actorName,actorModule,via,action,targetType,targetId,summary,meta\r\n')
    expect(await text(writeAuditExport(test, { from: '2026-11-10', to: '2026-11-10' }, 'ndjson'))).toBe('')
  })
})
