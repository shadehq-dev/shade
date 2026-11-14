import { validation } from '../../../kernel/errors.ts'
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from '../shared/import.ts'

/*
 * Reading an import's file (decision 0005 point 15): CSV in the dialect SHADE's own exports write (UTF-8, an optional
 * byte order mark, a header row, commas, RFC 4180 quotes, CRLF or LF, and a `'` before a value a spreadsheet would take
 * for a formula), or JSON, an array of objects. No dependency: the dialect is small.
 */

/** One row of a file: where it starts (the header is row 1 in a CSV; a JSON array counts from 1), and its values by column. */
export interface ImportFileRow {
  row: number
  values: Record<string, unknown>
}

export interface ImportFile {
  format: 'csv' | 'json'
  /** Every column, in the file's order (a JSON file's: each key as it first appears). */
  columns: string[]
  rows: ImportFileRow[]
}

/** What SHADE's exports put before a value a spreadsheet would take for a formula (`csvCell`): taken off again. */
const FORMULA_GUARD = /^'(?=[=+\-@\t\r])/

/** The rows of a CSV text, each with the line it starts on and its cells. VALIDATION for a quote that never closes. */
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
        if (j >= source.length) throw validation({ key: 'entries.import.errors.csvQuote', params: { line } }, `A quote opened on line ${line} is never closed`)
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
        throw validation({ key: 'entries.import.errors.csvQuote', params: { line } }, `Line ${line} has text after a closing quote`)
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

/** Whether a CSV row is empty: one empty cell (a blank line). */
const blank = (cells: string[]) => cells.length === 1 && cells[0] === ''

function readCsv(text: string): ImportFile {
  const [header, ...rest] = parseCsv(text).filter(row => !blank(row.cells))
  const columns = (header?.cells ?? []).map(column => column.trim())
  const seen = new Set<string>()
  for (const column of columns) {
    if (seen.has(column)) throw validation({ key: 'entries.import.errors.columnTwice', params: { column } }, `The column "${column}" is in the header twice`)
    seen.add(column)
  }
  if (rest.length > IMPORT_MAX_ROWS) throw validation({ key: 'entries.import.errors.tooManyRows', params: { max: IMPORT_MAX_ROWS } }, `A file has at most ${IMPORT_MAX_ROWS} rows`)
  const rows = rest.map(({ line, cells }) => {
    if (cells.length > columns.length) throw validation({ key: 'entries.import.errors.csvCells', params: { row: line } }, `Row ${line} has more cells than the header has columns`)
    // A row with fewer cells leaves the last columns empty, as spreadsheets write them.
    return { row: line, values: Object.fromEntries(columns.map((column, index) => [column, cells[index] ?? ''])) }
  })
  return { format: 'csv', columns, rows }
}

function readJson(text: string): ImportFile {
  let parsed: unknown
  try {
    parsed = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text)
  } catch {
    throw validation({ key: 'entries.import.errors.jsonSyntax' }, 'The file is not valid JSON')
  }
  if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
    throw validation({ key: 'entries.import.errors.jsonShape' }, 'A JSON file holds an array of objects, one per entry')
  }
  if (parsed.length > IMPORT_MAX_ROWS) throw validation({ key: 'entries.import.errors.tooManyRows', params: { max: IMPORT_MAX_ROWS } }, `A file has at most ${IMPORT_MAX_ROWS} rows`)
  const columns = [...new Set(parsed.flatMap(item => Object.keys(item as object)))]
  return { format: 'json', columns, rows: parsed.map((values, index) => ({ row: index + 1, values: values as Record<string, unknown> })) }
}

/**
 * An import's file, by its name's extension (`.csv` or `.json`): its columns and rows. VALIDATION for a file over 5 MB
 * or 5,000 rows, without rows, not UTF-8, or not in its format.
 */
export function readImportFile(name: string, data: Uint8Array): ImportFile {
  if (data.byteLength > IMPORT_MAX_BYTES) throw validation({ key: 'entries.import.errors.tooLarge', params: { mb: IMPORT_MAX_BYTES / 1024 / 1024 } }, 'A file is at most 5 MB')
  const format = /\.csv$/i.test(name) ? 'csv' : /\.json$/i.test(name) ? 'json' : null
  if (!format) throw validation({ key: 'entries.import.errors.format' }, 'Choose a .csv or .json file')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    throw validation({ key: 'entries.import.errors.encoding' }, 'Save the file as UTF-8 first')
  }
  const file = format === 'csv' ? readCsv(text) : readJson(text)
  if (!file.rows.length) throw validation({ key: 'entries.import.errors.empty' }, 'The file has no rows to import')
  return file
}
