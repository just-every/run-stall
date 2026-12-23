// Turn a shop's Squarespace exports into the files Stall's and Pier's reviewed imports take.
// It reads and writes local files only and sends nothing anywhere. The shop's currency
// and delivery countries come from `market` in src/branding.json.
//   node examples/squarespace-move-in/prepare.mjs <exports folder> <output folder> [order numbers that stay, comma separated] [Pier warehouse]
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chunk, lines, sum } from '../move-in/shared.mjs'
import { orders } from './orders.mjs'
import { people } from './people.mjs'
import { productFile, products } from './products.mjs'
import { stock } from './stock.mjs'

export function prepare(files, stays = [], warehouse = 'Main', market) {
 const left = [], leave = (what, why, count = 1) => left.push({ what, why, count })
 const catalog = products(files.products), goods = catalog.filter(product => product.type === 'PHYSICAL')
 for (const product of catalog) if (!goods.includes(product)) leave(`${product.type.toLowerCase() || 'untyped'} product ${product.title}`, 'only physical goods move. A class has a date and a limit on places, which Stall does not keep.')
 const { customers, consent, yesToConfirm, yesWithoutDate } = people(files.profiles, leave)
 const { history, open, finish, source, books } = orders(files.orders, stays, goods, leave, market)
 const counted = stock(goods, open, leave, warehouse), money = list => ({ orders: list.length, paidCents: sum(list.filter(order => order.paid ?? true), order => order.totalCents ?? order.expectedTotalCents) })
 return { products: productFile(goods), customers: chunk(customers, 200), consent: chunk(consent, 200), yesToConfirm: chunk(yesToConfirm, 200), yesWithoutDate, history: chunk(history, 200), open, finish, ...counted, left, totals: {
  products: { listings: goods.length, notGoods: catalog.length - goods.length }, people: { mailboxes: customers.length, saidNo: consent.length, saidYes: yesToConfirm.length + yesWithoutDate.length },
  source, history: { ...money(history), refundedCents: sum(history.flatMap(order => order.refunds ?? []), refund => refund.amountCents) }, open: money(open),
  finishInSquarespace: { orders: finish.length, paidCents: sum(finish, order => order.paidCents), refundedCents: sum(finish, order => order.refundedCents) }, keptForTheBooks: books,
 } }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 const [from, to, stays = '', warehouse] = process.argv.slice(2)
 if (!from || !to) { console.error('Usage: node examples/squarespace-move-in/prepare.mjs <exports folder> <output folder> [order numbers that stay in Squarespace] [Pier warehouse]'); process.exit(1) }
 const read = name => readFile(join(from, `${name}.csv`), 'utf8')
 const [products, orders, profiles, branding] = await Promise.all([read('products'), read('orders'), read('profiles'), readFile(new URL('../../src/branding.json', import.meta.url), 'utf8')])
 const ready = prepare({ products, orders, profiles }, stays.split(',').filter(Boolean), warehouse, JSON.parse(branding).market)
 const json = value => JSON.stringify(value, null, 1) + '\n'
 await mkdir(to, { recursive: true })
 const written = { 'products-for-stall.csv': ready.products, 'open-orders.json': json(ready.open),
  'stock.csv': lines(['SKU', 'Name', 'Opening stock', 'After open orders', 'Squarespace stock'], ready.stock.map(row => [row.sku, row.name, row.opening, row.afterOpenOrders, row.squarespace])),
  'report.json': json({ totals: ready.totals, finishInSquarespace: ready.finish, notMoved: ready.left, saidYesWithoutDate: ready.yesWithoutDate }) }
 for (const [kind, name] of [['customers', 'customers'], ['consent', 'consent'], ['yesToConfirm', 'yes-to-confirm'], ['history', 'history']]) for (const [i, part] of ready[kind].entries()) written[`${name}-${i + 1}.json`] = json(part)
 for (const [kind, text] of Object.entries(ready.pier)) written[`pier-${kind}.csv`] = text
 await Promise.all(Object.entries(written).map(([name, text]) => writeFile(join(to, name), text)))
 console.log(json(ready.totals))
}
