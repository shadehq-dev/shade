// The points a file cites (docs/decisions/index.md, "How records change"): every `NNNN point N` or `N.M` cited in code,
// tests, docs or another record must still be a point of record NNNN, so a record can be shortened (F5) without
// breaking what cites it. `node scripts/decisions.mjs` runs it with the citations check.

/** The section that holds a record's points: "Decision", or "What it decides" in the short shape. */
const POINTS_SECTION = /^## (Decision|What it decides)\s*$/

/**
 * A record's points, as labels: `13`, `13.10`, `9.9.2`. A top-level point starts a line (`13. **…**`); a sub-point is
 * numbered under it, indented (`   10. …`, one level deeper per indent), or labelled in full (`- 19.1. **…**`, `6.1 **…`, `- **16.1 …**`).
 */
export function pointsOf(text) {
  const points = new Set()
  let inSection = false
  let stack = [] // [indent, number] from the top-level point down
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) {
      inSection = POINTS_SECTION.test(line)
      stack = []
      continue
    }
    if (!inSection) continue
    const full = /^\s*(?:- )?(?:\*\*)?(\d+(?:\.\d+)+)\.?[\s*]/.exec(line)
    if (full) {
      points.add(full[1])
      continue
    }
    const numbered = /^(\s*)(?:- )?(\d+)\.\s/.exec(line)
    if (!numbered) continue
    const indent = numbered[1].length
    if (indent === 0) stack = []
    else {
      if (!stack.length) continue // a numbered list before the first point
      while (stack.length && stack.at(-1)[0] >= indent) stack.pop()
      if (!stack.length) continue
    }
    stack.push([indent, numbered[2]])
    points.add(stack.map(([, number]) => number).join('.'))
  }
  return points
}

// `0018 point 13.10`, `decision 0018 point 13`, `[0018](0018-….md) point 11.6`, `Record 0007, point 9`, `0018's point
// 6`, `0004 points 6 and 7`, `points 9 to 11`: the record, then each point named after "point" or "points".
export const LABEL = String.raw`[1-9]\d*(?:\.[1-9]\d*)*(?![\d-]| (?:January|February|March|April|May|June|July|August|September|October|November|December)\b)`
const CITATION = new RegExp(String.raw`(?<![\w.#:/\\])(?<!\bold )(00\d\d)(?:\]\(\d{4}-[a-z0-9-]+\.md(?:#[^)]*)?\))?(?:'s)?,? (points?) (${LABEL}(?:(?:, | and | to | or |, and )${LABEL})*)`, 'g')

/** The points a text cites: `{ record, point, line }`. Points of the same record cited without its number are not read. */
export function citedPoints(text) {
  const found = []
  for (const match of text.matchAll(CITATION)) {
    const line = text.slice(0, match.index).split('\n').length
    for (const point of match[3].split(/, and |, | and | to | or /)) found.push({ record: match[1], point, line })
  }
  return found
}

/**
 * What a file cites that its record no longer has: `file:line: NNNN point N`. `points` maps a record's number to its
 * points; a number with no record is the citations check's to report, not this one's.
 */
export function missingPoints(file, text, points) {
  return citedPoints(text)
    .filter(({ record, point }) => points.has(record) && !points.get(record).has(point))
    .map(({ record, point, line }) => `${file}:${line}: ${record} point ${point}`)
}
