// Small readers and writers the other files here share.
import { rows } from '../shopify-move-in/prepare.mjs'

/** Squarespace marks some product columns "[Non Editable]"; the name before that is what counts. */
export const table = text => rows(text).map(row => Object.fromEntries(Object.entries(row).map(([name, value]) => [name.replace(/ \[Non Editable\]$/i, ''), value])))
export const need = (list, file, names) => {
 if (!list.length) throw new Error(`${file} has no rows.`)
 const missing = names.filter(name => !(name in list[0]))
 if (missing.length) throw new Error(`${file} has no column called ${missing.join(', ')}. Use the file as Squarespace exported it.`)
 return list
}
export const cents = text => { if (!/^-?\d+(\.\d{1,2})?$/.test(text)) throw new Error(`"${text}" is not an amount.`); return Math.round(Number(text) * 100) }
/** "2026-03-08 09:15:00 -0500" keeps its own offset. A time without one is refused, not guessed. */
export const iso = text => {
 const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.\d+)? ?(Z|[+-]\d\d:?\d\d)$/.exec(text)
 if (!m) throw new Error(`"${text}" is not a time with its offset.`)
 return `${m[1]}T${m[2]}${m[3] === 'Z' ? 'Z' : m[3].replace(/^(...):?(..)$/, '$1:$2')}`
}
export const mail = text => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text.toLowerCase() : ''
export const yes = text => /^(yes|true)$/i.test(text)
export const sum = (list, value) => list.reduce((total, item) => total + value(item), 0)
export const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

const quote = text => /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
export const lines = (head, body) => [head, ...body].map(row => row.map(cell => quote(String(cell ?? ''))).join(',') + '\n').join('')
