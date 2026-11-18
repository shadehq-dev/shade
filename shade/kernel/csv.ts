/*
 * CSV as SHADE's exports write it and its imports read it (decision 0005 point 15, decision 0019 point 12): UTF-8, an
 * optional byte order mark, commas, RFC 4180 quotes, CRLF or LF, and a `'` before a value a spreadsheet would run as a
 * formula. No dependency: the dialect is small. A plugin that writes or reads a CSV uses these, so the guard is one.
 */

/** A CSV cell: a leading `=`, `+`, `-`, `@`, tab or carriage return gets a `'`; quoted per RFC 4180 when needed. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** A CSV text that is not well formed: the line where the problem is. */
export class CsvSyntaxError extends Error {
  readonly line: number
  constructor(line: number, message: string) {
    super(message)
    this.name = 'CsvSyntaxError'
    this.line = line
  }
}

/** What `csvCell` puts before a value a spreadsheet would take for a formula: taken off again. */
const FORMULA_GUARD = /^'(?=[=+\-@\t\r])/

/** The rows of a CSV text, each with the line it starts on and its cells. A `CsvSyntaxError` for a quote that never closes. */
export function parseCsv(text: string): { line: number, cells: string[] }[] {
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text
  const rows: { line: number, cells: string[] }[] = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let line = 1
  let start = 1
  let i = 0
  const endCell = () => {
    cells.push(quoted ? cell : cell.replace(FORMULA_GUARD, ''))
    cell = ''
    quoted = false
  }
  const endRow = () => {
    endCell()
    rows.push({ line: start, cells })
    cells = []
  }
  while (i < source.length) {
    const char = source[i]!
    if (char === '"' && cell === '' && !quoted) {
      // A quoted cell: up to the quote that is not doubled.
      let j = i + 1
      for (;;) {
        if (j >= source.length) throw new CsvSyntaxError(line, `A quote opened on line ${line} is never closed`)
        if (source[j] === '"') {
          if (source[j + 1] === '"') {
            cell += '"'
            j += 2
            continue
          }
          break
        }
        if (source[j] === '\n') line++
        cell += source[j]
        j++
      }
      i = j + 1
      const next = source[i]
      if (next !== undefined && next !== ',' && next !== '\n' && !(next === '\r' && source[i + 1] === '\n')) {
        throw new CsvSyntaxError(line, `Line ${line} has text after a closing quote`)
      }
      // Kept as written: a quoted value is what it says, with its guard already undone below.
      cell = cell.replace(FORMULA_GUARD, '')
      quoted = true
      continue
    }
    if (char === ',') {
      endCell()
    } else if (char === '\n' || (char === '\r' && source[i + 1] === '\n')) {
      if (char === '\r') i++
      endRow()
      line++
      start = line
    } else {
      cell += char
    }
    i++
  }
  if (cell !== '' || quoted || cells.length) endRow()
  return rows
}
