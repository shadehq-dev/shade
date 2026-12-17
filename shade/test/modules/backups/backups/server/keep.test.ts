import { describe, expect, it } from 'vitest'
import { backupIdAt, backupsToKeep, backupTime } from '../../../../../modules/backups/backups/server/keep.ts'

const day = (n: number, hour = 3) => new Date(Date.UTC(2026, 10, 11 - n, hour))
const entries = (times: Date[]) => times.map(at => ({ id: backupIdAt(at), at }))

describe('which backups stay (decision 0007 point 9.4)', () => {
  it('names a backup by its UTC time and reads the time back', () => {
    expect(backupIdAt(new Date('2026-11-11T03:00:05.123Z'))).toBe('backup-20261111T030005Z')
    expect(backupTime('backup-20261111T030005Z')).toEqual(new Date('2026-11-11T03:00:05Z'))
    expect(backupTime('backup-x')).toBeNull()
    expect(backupTime('media')).toBeNull()
  })

  it('keeps the newest of each of the last 7 days, 4 weeks and 6 months', () => {
    // A backup a day, 200 days back, two on the newest day.
    const all = entries([...Array.from({ length: 200 }, (_, n) => day(n)), day(0, 15)])
    const kept = backupsToKeep(all, { daily: 7, weekly: 4, monthly: 6 })
    const times = all.filter(entry => kept.has(entry.id)).map(entry => entry.at.toISOString()).sort().reverse()
    // The second backup of the newest day replaces the first; six more days; then the newest of the weeks and months before.
    expect(times.slice(0, 7)).toEqual([day(0, 15), ...[1, 2, 3, 4, 5, 6].map(n => day(n))].map(at => at.toISOString()))
    // 7 days; the weeks of 9 and 2 Nov are covered by them, so only the weeks of 26 and 19 Oct add one each (1 Nov, 25 Oct); the months Oct to Jun add 31 Oct, 30 Sep, 31 Aug, 31 Jul and 30 Jun (Nov is covered).
    expect(kept.size).toBe(7 + 2 + 5)
    expect(kept.has(backupIdAt(day(0)))).toBe(false)
    // The newest backup of October is the 31st; of September the 30th.
    expect(kept.has(backupIdAt(new Date(Date.UTC(2026, 9, 31, 3))))).toBe(true)
    expect(kept.has(backupIdAt(new Date(Date.UTC(2026, 8, 30, 3))))).toBe(true)
    expect(kept.has(backupIdAt(new Date(Date.UTC(2026, 4, 31, 3))))).toBe(false)
  })

  it('keeps what there is when there are fewer than the periods, and nothing for a period of 0', () => {
    const few = entries([day(0), day(3)])
    expect([...backupsToKeep(few, { daily: 7, weekly: 4, monthly: 6 })].sort()).toEqual(few.map(entry => entry.id).sort())
    expect(backupsToKeep(few, { daily: 1, weekly: 0, monthly: 0 })).toEqual(new Set([few[0]!.id]))
    expect(backupsToKeep([], { daily: 7, weekly: 4, monthly: 6 })).toEqual(new Set())
  })
})
