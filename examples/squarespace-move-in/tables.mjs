// Squarespace's own way of writing its tables.
import { rows } from '../move-in/shared.mjs'

/** Squarespace marks some product columns "[Non Editable]"; the name before that is what counts. */
export const table = text => rows(text).map(row => Object.fromEntries(Object.entries(row).map(([name, value]) => [name.replace(/ \[Non Editable\]$/i, ''), value])))
export const need = (list, file, names) => {
 if (!list.length) throw new Error(`${file} has no rows.`)
 const missing = names.filter(name => !(name in list[0]))
 if (missing.length) throw new Error(`${file} has no column called ${missing.join(', ')}. Use the file as Squarespace exported it.`)
 return list
}
export const yes = text => /^(yes|true)$/i.test(text)
