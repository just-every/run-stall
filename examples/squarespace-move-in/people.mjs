// Squarespace's Profiles CSV as customers and their answer to marketing.
import { mail } from '../move-in/shared.mjs'
import { need, table, yes } from './tables.mjs'

/** One row per mailbox. A "no" on any of its rows wins. */
export function people(text, leave) {
 const found = new Map(), noted = { phone: 0, address: 0 }
 for (const row of need(table(text), 'profiles.csv', ['Email', 'First Name', 'Last Name', 'Tags', 'Accepts Marketing'])) {
  const email = mail(row.Email), name = `${row['First Name']} ${row['Last Name']}`.trim()
  if (!email) { leave(`profile ${name}`.trim(), 'no email address, which is how Stall knows a customer'); continue }
  if (row['Shipping Phone Number']) noted.phone++
  if (row['Shipping Address 1']) noted.address++
  const before = found.get(email), tags = row.Tags.split(',').map(tag => tag.trim()).filter(Boolean)
  found.set(email, { name: before?.name || name || email, tags: [...new Set([...before?.tags ?? [], ...tags])], email: (before?.email ?? true) && yes(row['Accepts Marketing']),
   since: before?.since || row['Subscriber Since'] || null, source: before?.source || row['Subscriber Source'] || null })
 }
 if (noted.phone) leave('customer phone numbers', 'the customer list keeps email, name and tags', noted.phone)
 if (noted.address) leave('default addresses', 'customers save their own; past orders keep the address they went to', noted.address)
 const all = [...found], said = all.filter(([, person]) => person.email), dated = ([, { since }]) => Number.isFinite(Date.parse(since))
 return {
  customers: all.map(([email, { name, tags }]) => ({ email, name, tags })),
  consent: all.filter(([, person]) => !person.email).map(([email]) => ({ email, channel: 'email', status: 'unsubscribed' })),
  // The date is what Squarespace noted. The owner confirms on the Customers page that each yes is one.
  yesToConfirm: said.filter(dated).map(([email, { since, source }]) => ({ email, channel: 'email', status: 'subscribed', proof: { source: `Squarespace: ${source || 'source not exported'}`, at: since, reference: 'Squarespace contacts export' } })),
  yesWithoutDate: said.filter(person => !dated(person)).map(([email]) => email),
 }
}
