import { parseCSV } from './csv'
import { importError } from './validation'

export type ShopifyRow = { row: number; values: Map<string, string> }
export const cell = (row: ShopifyRow, ...columns: string[]) =>
 columns.map(column => row.values.get(column.toLowerCase()) ?? '').find(value => value !== '') ?? ''

export function shopifyRows(csv: string, required: string[][], limit: number, name: string): ShopifyRow[] {
 const [header, ...records] = parseCSV(csv, true, name, limit)
 const columns = header?.cells.map(column => column.trim().toLowerCase()) ?? []
 if (required.some(aliases => !aliases.some(name => columns.includes(name.toLowerCase()))))
  importError('CSV_HEADERS', `Upload the original Shopify ${name} CSV. Required columns: ${required.map(aliases => aliases.join(' / ')).join(', ')}.`)
 return records.map(({ cells, row }) => {
  if (cells.length !== columns.length) importError('CSV_COLUMNS', `CSV row ${row} has ${cells.length} fields instead of ${columns.length}.`)
  const values = new Map<string, string>()
  for (const [index, name] of columns.entries()) {
   const value = cells[index]
   if (value && values.has(name) && values.get(name) !== value && name !== 'phone')
    importError('CSV_HEADERS', `CSV row ${row} repeats the column ${name} with conflicting values.`)
   // The orders export documents two Phone columns. Neither is mapped.
   if (value) values.set(name, value)
  }
  return { row, values }
 })
}

export function shopifyCents(input: string, field: string, optional = false) {
 if (optional && input === '') return 0
 if (!/^\d+(?:\.\d{1,2})?$/.test(input)) importError('CSV_PRICE', `${field} must be a nonnegative decimal with at most two decimal places.`)
 const [whole, fraction = ''] = input.split('.')
 const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
 if (!Number.isSafeInteger(cents) || cents > 100000000) importError('CSV_PRICE', `${field} exceeds the supported amount.`)
 return cents
}

export function shopifyValueProblem(error: unknown): error is Error {
 return error instanceof Error && 'code' in error && typeof error.code === 'string' &&
  /^(CSV_|PRODUCT_|LISTING_|INPUT$|TOTAL_MISMATCH$)/.test(error.code)
}

export type Outcome = { kind: string; id: string; row: number; state: 'ready'|'already'|'excluded'; reason?: string }
export type Finding = { id: string; row: number; fields: string[]; reason: string }

export function entity(id: string, row: number, kind: string, reason?: string): Outcome {
 return { kind, id, row, state: reason ? 'excluded' : 'ready', ...(reason ? { reason } : {}) }
}

export function unmapped(rows: ShopifyRow[], mapped: string[], id: string, findings: Finding[]) {
 const known = new Set(mapped.map(name => name.toLowerCase()))
 for (const row of rows) {
  const fields = [...row.values.keys()].filter(name => !known.has(name))
  if (fields.length) findings.push({ id, row: row.row, fields, reason: 'These populated fields have no equivalent in this CSV importer. Keep the original export.' })
 }
}
