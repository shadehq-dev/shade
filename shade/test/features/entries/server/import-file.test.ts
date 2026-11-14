import { describe, expect, it } from 'vitest'
import { parseCsv, readImportFile } from '../../../../features/entries/server/import-file.ts'
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from '../../../../features/entries/shared/import.ts'

const bytes = (text: string) => new TextEncoder().encode(text)

describe('parseCsv (decision 0005 point 15)', () => {
  it('reads the dialect SHADE writes: a BOM, CRLF, quotes, doubled quotes and newlines in cells', () => {
    const text = '\uFEFFtitle,slug\r\n"Hello, world","say ""hi"""\r\n"two\r\nlines",b\r\n'
    expect(parseCsv(text)).toEqual([
      { line: 1, cells: ['title', 'slug'] },
      { line: 2, cells: ['Hello, world', 'say "hi"'] },
      { line: 3, cells: ['two\r\nlines', 'b'] }
    ])
  })

  it('takes LF line ends, a last line without one, and empty cells', () => {
    expect(parseCsv('a,b\n1,\n,2')).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 2, cells: ['1', ''] },
      { line: 3, cells: ['', '2'] }
    ])
  })

  it('numbers a row by where it starts, after a cell that spans lines', () => {
    expect(parseCsv('a\n"x\ny\nz"\nnext\n').map(row => row.line)).toEqual([1, 2, 5])
  })

  it('undoes the quote SHADE puts before a value a spreadsheet would read as a formula', () => {
    expect(parseCsv('a\n\'=SUM(1)\n\'-5\n\'plain\n').map(row => row.cells[0])).toEqual(['a', '=SUM(1)', '-5', '\'plain'])
  })

  it('refuses a quote that is never closed, or text after a closing quote', () => {
    expect(() => parseCsv('a\n"open')).toThrow(expect.objectContaining({ code: 'VALIDATION', key: 'entries.import.errors.csvQuote' }))
    expect(() => parseCsv('a\n"x"y')).toThrow(expect.objectContaining({ code: 'VALIDATION', key: 'entries.import.errors.csvQuote' }))
  })
})

describe('readImportFile (decision 0005 point 15)', () => {
  it('reads a CSV file with a header row into rows by column, leaving out empty lines', () => {
    const file = readImportFile('posts.csv', bytes('title,slug\r\nOne,one\r\n\r\nTwo,two\r\n'))
    expect(file).toEqual({
      format: 'csv',
      columns: ['title', 'slug'],
      rows: [{ row: 2, values: { title: 'One', slug: 'one' } }, { row: 4, values: { title: 'Two', slug: 'two' } }]
    })
  })

  it('refuses a CSV row with more cells than the header, and a header twice', () => {
    expect(() => readImportFile('a.csv', bytes('a,b\n1,2,3\n'))).toThrow(expect.objectContaining({ key: 'entries.import.errors.csvCells', params: { row: 2 } }))
    expect(() => readImportFile('a.csv', bytes('a,a\n1,2\n'))).toThrow(expect.objectContaining({ key: 'entries.import.errors.columnTwice', params: { column: 'a' } }))
  })

  it('reads a JSON array of objects, each its number in the array', () => {
    const file = readImportFile('posts.json', bytes('[{"title":"One","seo":{"title":"x"}},{"title":"Two"}]'))
    expect(file).toEqual({
      format: 'json',
      columns: ['title', 'seo'],
      rows: [{ row: 1, values: { title: 'One', seo: { title: 'x' } } }, { row: 2, values: { title: 'Two' } }]
    })
  })

  it('refuses JSON that is not an array of objects, and a file of another kind', () => {
    expect(() => readImportFile('a.json', bytes('{"title":"x"}'))).toThrow(expect.objectContaining({ key: 'entries.import.errors.jsonShape' }))
    expect(() => readImportFile('a.json', bytes('[1]'))).toThrow(expect.objectContaining({ key: 'entries.import.errors.jsonShape' }))
    expect(() => readImportFile('a.json', bytes('[{'))).toThrow(expect.objectContaining({ key: 'entries.import.errors.jsonSyntax' }))
    expect(() => readImportFile('a.xlsx', bytes('x'))).toThrow(expect.objectContaining({ key: 'entries.import.errors.format' }))
  })

  it('refuses a file over 5 MB, one over 5,000 rows, an empty one and one that is not UTF-8', () => {
    expect(() => readImportFile('a.csv', new Uint8Array(IMPORT_MAX_BYTES + 1))).toThrow(expect.objectContaining({ key: 'entries.import.errors.tooLarge' }))
    const many = `title\n${Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `t${i}`).join('\n')}\n`
    expect(() => readImportFile('a.csv', bytes(many))).toThrow(expect.objectContaining({ key: 'entries.import.errors.tooManyRows' }))
    expect(readImportFile('a.csv', bytes(`title\n${Array.from({ length: IMPORT_MAX_ROWS }, (_, i) => `t${i}`).join('\n')}\n`)).rows).toHaveLength(IMPORT_MAX_ROWS)
    expect(() => readImportFile('a.json', bytes(JSON.stringify(Array.from({ length: IMPORT_MAX_ROWS + 1 }, () => ({})))))).toThrow(expect.objectContaining({ key: 'entries.import.errors.tooManyRows' }))
    expect(() => readImportFile('a.csv', bytes('title\n'))).toThrow(expect.objectContaining({ key: 'entries.import.errors.empty' }))
    expect(() => readImportFile('a.json', bytes('[]'))).toThrow(expect.objectContaining({ key: 'entries.import.errors.empty' }))
    expect(() => readImportFile('a.csv', new Uint8Array([0x74, 0x0A, 0xFF, 0xFE, 0x0A]))).toThrow(expect.objectContaining({ key: 'entries.import.errors.encoding' }))
  })
})
