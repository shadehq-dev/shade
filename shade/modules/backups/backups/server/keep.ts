import type { BackupKeep } from '../shared/backups.ts'

/** The moment a backup's folder name stands for: `backup-20261111T030000Z`. */
export function backupTime(id: string): Date | null {
  const match = /^backup-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?:-[a-z0-9-]{1,40})?$/.exec(id)
  return match ? new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`) : null
}

export const backupIdAt = (time: Date, note?: string) => `backup-${time.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}${note ? `-${note}` : ''}`

/** The Monday of the week a day is in, as `YYYY-MM-DD` (UTC). */
function weekOf(time: Date): string {
  const monday = new Date(Date.UTC(time.getUTCFullYear(), time.getUTCMonth(), time.getUTCDate()))
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  return monday.toISOString().slice(0, 10)
}

/**
 * Which of the good backups stay (decision 0007 point 9.4): the newest of each of the last `daily` days that have a
 * backup, of the last `weekly` weeks and of the last `monthly` months (UTC; weeks start on Monday). A backup kept by
 * any of the three stays. Newest first in the answer's order is not promised; it is a set of ids.
 */
export function backupsToKeep(backups: readonly { id: string, at: Date }[], keep: BackupKeep): Set<string> {
  const kept = new Set<string>()
  const newestFirst = [...backups].sort((a, b) => b.at.getTime() - a.at.getTime())
  const buckets: [number, (time: Date) => string][] = [
    [keep.daily, time => time.toISOString().slice(0, 10)],
    [keep.weekly, weekOf],
    [keep.monthly, time => time.toISOString().slice(0, 7)]
  ]
  for (const [count, bucketOf] of buckets) {
    const seen = new Set<string>()
    for (const backup of newestFirst) {
      const bucket = bucketOf(backup.at)
      if (seen.has(bucket)) continue
      if (seen.size >= count) break
      seen.add(bucket)
      kept.add(backup.id)
    }
  }
  return kept
}
