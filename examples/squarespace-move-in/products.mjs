// Squarespace's Products CSV, read as products with their variants, and written in the
// column layout that Stall's full product import takes: options, photos, sale prices,
// addresses and publication come along.
import { lines } from '../move-in/shared.mjs'
import { need, table, yes } from './tables.mjs'

const options = [1, 2, 3]
const head = ['Handle', 'Title', 'Body (HTML)', 'Type', 'Tags', 'Published', 'Status', ...options.flatMap(n => [`Option${n} Name`, `Option${n} Value`]),
 'Variant SKU', 'Variant Price', 'Variant Compare At Price', 'Image Src', 'Image Position', 'Image Alt Text']

/** One entry per product. A variant row leaves the product's own columns empty and repeats its Product ID. */
export function products(text) {
 const found = new Map()
 for (const row of need(table(text), 'products.csv', ['Product ID', 'Product Type', 'Product URL', 'Title', 'Description', 'SKU', 'Option Name 1', 'Option Value 1', 'Price', 'Sale Price', 'On Sale', 'Stock', 'Visible'])) {
  const id = row['Product ID']
  if (!found.has(id)) found.set(id, { id, type: row['Product Type'].toUpperCase(), title: row.Title, slug: row['Product URL'].split('/').filter(Boolean).at(-1) ?? '', first: row, variants: [] })
  found.get(id).variants.push({ sku: row.SKU, stock: row.Stock, row, values: options.map(n => row[`Option Value ${n}`]).filter(Boolean) })
 }
 return [...found.values()]
}

const names = text => (text ?? '').split(',').map(name => name.trim().replace(/^\/+/, '')).filter(Boolean)
export function productFile(list) {
 const body = []
 for (const { slug, title, first, variants } of list) {
  const [category = '', ...more] = names(first.Categories), images = (first['Hosted Image URLs'] ?? '').split(/\s+/).filter(Boolean)
  for (let i = 0; i < Math.max(variants.length, images.length); i++) {
   const row = variants[i]?.row, sale = row && yes(row['On Sale'])
   body.push([slug, ...(i ? Array(6).fill('') : [title, first.Description, category, [...names(first.Tags), ...more].join(', '), yes(first.Visible), 'active']),
    ...options.flatMap(n => row ? [variants[0].row[`Option Name ${n}`], row[`Option Value ${n}`]] : ['', '']),
    ...(row ? [row.SKU, sale ? row['Sale Price'] : row.Price, sale ? row.Price : ''] : ['', '', '']),
    ...(images[i] ? [images[i], i + 1, title] : ['', '', ''])])
  }
 }
 return lines(head, body)
}
