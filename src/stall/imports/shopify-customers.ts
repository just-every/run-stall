import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index'
import { addressValue } from '../customers/account'
import type { Profile } from '../customers/directory'
import { email, fail, text } from '../model'
import { cell, entity, unmapped, shopifyRows, shopifyValueProblem, type ShopifyRow, type Finding, type Outcome } from './shopify-csv'

const addressColumns = ['Default Address Address1', 'Default Address Address2', 'Default Address City',
 'Default Address Province Code', 'Default Address Zip', 'Default Address Country Code']
const channels = ['email', 'sms', 'whatsapp'] as const
const consentColumn = (channel: typeof channels[number]) => `Accepts ${channel} Marketing`
type Address = ReturnType<typeof addressValue>
type Consent = { id: string; channel: 'email'|'sms'; proof?: string; repair?: true }
type PendingCustomer = { id: string; email: string; emailHash: string; value: Profile }
type PendingAddress = { id: string; email: string; value: Address }
type PendingConsent = Consent & { email: string; emailHash: string }
type CustomerPlan = {
 outcomes: Outcome[]; findings: Finding[]; customers: PendingCustomer[]; addresses: PendingAddress[]; consents: PendingConsent[]
}
const exclude = (outcome: Outcome, reason: string) => Object.assign(outcome, { state: 'excluded', reason })

function customerFields(row: ShopifyRow, id: string, findings: Finding[]) {
 const first = cell(row, 'First Name'), last = cell(row, 'Last Name')
 const name = first || last ? text([first, last].filter(Boolean).join(' '), 'Customer name', 200) : ''
 const tags = [...new Set(cell(row, 'Tags').split(',').map(value => value.trim()).filter(Boolean))]
 const validTags = tags.filter(tag => tag.length <= 40).slice(0, 50)
 if (validTags.length !== tags.length)
  findings.push({ id, row: row.row, fields: ['tags'], reason: 'Tags longer than 40 characters or beyond the 50-tag directory limit were excluded.' })
 const note = cell(row, 'Note')
 if (note.length > 2000)
  findings.push({ id, row: row.row, fields: ['note'], reason: 'The original note exceeds the 2,000-character limit and was excluded in full.' })
 return { name, tags: validTags, note: note.length <= 2000 ? note : '' }
}

export async function planShopifyCustomers(db: D1Database, csv: string, source: string): Promise<CustomerPlan> {
 const rows = shopifyRows(csv, ['First Name', 'Last Name', 'Email', 'Accepts Email Marketing'].map(name => [name]), 10000, 'customers')
 const plan: CustomerPlan = { outcomes: [], findings: [], customers: [], addresses: [], consents: [] }
 const [profiles, addresses, consents, suppressions, erasures] = await db.batch<{
  id: string; email: string; value_json: string; channel: string; source: string; subscribed: number; email_hash: string
 }>([
  db.prepare('SELECT e.email,c.id,c.value_json FROM st_customer_emails e JOIN st_customers c ON c.id=e.customer_id'),
  db.prepare('SELECT id,email,value_json FROM st_customer_addresses'),
  db.prepare('SELECT id,email,channel,subscribed,source FROM st_customer_consents ORDER BY seq'),
  db.prepare('SELECT email_hash,channel FROM st_customer_suppressions'),
  db.prepare('SELECT email_hash FROM st_review_erasures'),
 ])
 const profileIds = new Map(profiles.results.map(row => [row.id, row]))
 const profileEmails = new Map(profiles.results.map(row => [row.email, row]))
 const addressIds = new Map(addresses.results.map(row => [row.id, row]))
 const consentIds = new Map(consents.results.map(row => [row.id, row]))
 const suppressed = new Set(suppressions.results.map(row => JSON.stringify([row.email_hash,row.channel])))
 const latest = new Map(consents.results.filter(row=>row.source !== 'shopify_csv' || !row.subscribed).map(row => [JSON.stringify([row.email, row.channel]), row]))
 const erased = new Set(erasures.results.map(row => row.email_hash))
 const repeated = new Map<string, number>()
 for (const row of rows) {
  for (const [type, value] of [['id', cell(row, 'Customer ID')], ['email', cell(row, 'Email').trim().toLowerCase()]]) {
   if (value) { const key = JSON.stringify([type, value]); repeated.set(key, (repeated.get(key) ?? 0) + 1) }
  }
 }
 for (const row of rows) {
  const nativeId = cell(row, 'Customer ID')
  const id = /^\d{1,30}$/.test(nativeId) ? nativeId : `row-${row.row}`
  const profile = entity(id, row.row, 'customers')
  const address = addressColumns.some(column => cell(row, column)) ? entity(id, row.row, 'addresses') : null
  const consentRows = channels.flatMap(channel => {
   const value = cell(row, consentColumn(channel)).toLowerCase()
   return value ? [{ channel, value, outcome: entity(id,row.row,`${channel}Consent`) }] : []
  })
  const outcomes = [profile, ...(address ? [address] : []), ...consentRows.map(row => row.outcome)]
  plan.outcomes.push(...outcomes)
  unmapped([row], ['Customer ID','First Name','Last Name','Email','Tags','Note', ...addressColumns, ...channels.map(consentColumn)], id, plan.findings)
  try {
   if (nativeId && id.startsWith('row-')) fail('INPUT', 'Shopify Customer ID must be numeric.', 400)
   const rawEmail = cell(row, 'Email')
   if (!rawEmail) fail('INPUT', 'This profile has no email. The Stall directory and account use a verified mailbox.', 400)
   const mailbox = email(rawEmail), emailHash = sha256(mailbox)
   if ((repeated.get(JSON.stringify(['email',mailbox])) ?? 0) > 1 || (repeated.get(JSON.stringify(['id',nativeId])) ?? 0) > 1)
    fail('INPUT', 'Duplicate Shopify customer ID or mailbox. Resolve both source rows before reconciling them with Stall.', 400)
   if (erased.has(emailHash)) fail('INPUT', 'This contact was erased in Stall. Re-import would restore erased data.', 400)
   const targetId = 'shopify-'+sha256(JSON.stringify([source, nativeId || mailbox]))
   const existing = profileIds.get(targetId), existingEmail = profileEmails.get(mailbox)
   if ((existing && existing.email !== mailbox) || (existingEmail && existingEmail.id !== targetId))
    fail('INPUT', 'This Shopify identity overlaps an existing directory profile. Reconcile it in Customers.', 400)
   const { name, tags, note } = customerFields(row, id, plan.findings)
   const noteId = targetId + ':note'
   if (existing) {
    const current: Profile = JSON.parse(existing.value_json)
    if (canonicalJson([current.name, current.tags, current.notes.find(note => note.id === noteId)?.text ?? '']) === canonicalJson([name,tags,note]))
     profile.state = 'already'
    else exclude(profile, 'Existing customer differs from the export. Review the changes in Customers.')
   } else {
    plan.customers.push({ id: targetId, email: mailbox, emailHash,
     value: {name, tags, notes: note ? [{ id: noteId, text: note, by: 'Shopify', at: '' }] : []} })
   }
   if (address) {
    try {
     const [line1,line2,city,state,postal_code,country] = addressColumns.map(column => cell(row,column))
     const value = addressValue({name,line1,line2,city,state,postal_code,country})
     const saved = addressIds.get(targetId)
     if (saved?.email === mailbox && canonicalJson(JSON.parse(saved.value_json)) === canonicalJson(value)) address.state = 'already'
     else if (existing || saved) exclude(address, 'The existing customer address changed or was removed. Reconcile it in Customers.')
     else plan.addresses.push({id:targetId,email:mailbox,value})
    } catch (error) {
     if (!shopifyValueProblem(error)) throw error
     exclude(address, error.message)
    }
   }
   for (const {channel, value, outcome} of consentRows) {
    if (channel === 'whatsapp') { exclude(outcome, 'Stall has no WhatsApp consent channel.'); continue }
    if (!['yes','no'].includes(value)) { exclude(outcome, 'Consent needs an explicit Shopify yes or no.'); continue }
    const consentId = targetId + ':' + channel
    const previous = consentIds.get(consentId)
    const current = latest.get(JSON.stringify([mailbox,channel]))
    const blocked = suppressed.has(JSON.stringify([emailHash,channel]))
    if (value === 'yes') {
     if (current?.subscribed && !blocked) outcome.state = 'already'
     else exclude(outcome,'Shopify Customers CSV does not provide dated consent proof. Use the reviewed customer consent import with the original dated evidence.')
     continue
    }
    if (current && current.id !== consentId) { exclude(outcome, 'A later or independent Stall preference already governs this channel.'); continue }
    if (previous) {
     if (previous.email === mailbox && !previous.subscribed) {
      outcome.state = 'already'
      if (!blocked) {
       plan.consents.push({id:consentId,email:mailbox,emailHash,channel,repair:true})
       plan.findings.push({id,row:row.row,fields:[consentColumn(channel)],reason:'Restore the missing native suppression for this recorded withdrawal.'})
      }
     } else exclude(outcome, 'Existing Shopify consent differs from this export. Reconcile the channel before changing it.')
    } else if (existing) exclude(outcome, 'Missing import consent on an existing profile. Review the preference before changing it.')
    else plan.consents.push({id:consentId,email:mailbox,emailHash,channel,
     proof: JSON.stringify({source:'Shopify Customers CSV',reference:id,verification:'source_subscription_snapshot'})})
   }
  } catch (error) {
   if (!shopifyValueProblem(error)) throw error
   for (const outcome of outcomes) exclude(outcome, error.message)
  }
 }
 return plan
}

export function customerMoveStatements(db: D1Database, plan: CustomerPlan, actorTime: string) {
 // A row is below 10 KiB. Chunk JSON batches to stay below D1's bind size.
 const statements: D1PreparedStatement[] = []
 for (let offset = 0; offset < plan.customers.length; offset += 50) {
  const batch = plan.customers.slice(offset,offset+50)
  const identities = JSON.stringify(batch.map(row => [row.email,row.emailHash]))
  statements.push(db.prepare(`INSERT INTO st_guard(value) SELECT CASE WHEN NOT EXISTS(
   SELECT 1 FROM json_each(?) row JOIN st_review_erasures erased ON erased.email_hash=json_extract(row.value,'$[1]')
  ) THEN 1 ELSE 0 END`).bind(identities))
  statements.push(db.prepare(`INSERT INTO st_customers(id,revision,value_json,created_at)
   SELECT json_extract(value,'$[0]'), lower(hex(randomblob(16))), json_extract(value,'$[1]'), ? FROM json_each(?)`)
   .bind(actorTime,JSON.stringify(batch.map(row => [row.id, JSON.stringify({
    ...row.value, notes: row.value.notes.map(note => ({...note, at: actorTime})),
   })]))))
  statements.push(db.prepare(`INSERT INTO st_customer_emails(email,customer_id)
   SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)`)
   .bind(JSON.stringify(batch.map(row => [row.email,row.id]))))
 }
 for (let offset = 0; offset < plan.addresses.length; offset += 50) {
  const batch = JSON.stringify(plan.addresses.slice(offset,offset+50))
  statements.push(db.prepare(`INSERT INTO st_customer_addresses(id,email,revision,value_json,created_at)
   SELECT json_extract(value,'$.id'),json_extract(value,'$.email'),lower(hex(randomblob(16))),json_extract(value,'$.value'),?
   FROM json_each(?)`).bind(actorTime,batch))
 }
 for (let offset = 0; offset < plan.consents.length; offset += 100) {
  const batch = JSON.stringify(plan.consents.slice(offset,offset+100))
  statements.push(db.prepare(`INSERT INTO st_guard(value) SELECT CASE WHEN NOT EXISTS(
   SELECT 1 FROM json_each(?) row WHERE
    (SELECT c.id FROM st_customer_consents c WHERE c.email=json_extract(row.value,'$.email')
     AND c.channel=json_extract(row.value,'$.channel') ORDER BY c.seq DESC LIMIT 1)
    IS NOT (CASE WHEN json_extract(row.value,'$.repair') THEN json_extract(row.value,'$.id') END)
  ) THEN 1 ELSE 0 END`).bind(batch))
  statements.push(db.prepare(`INSERT OR IGNORE INTO st_customer_suppressions(email_hash,channel,created_at)
   SELECT json_extract(value,'$.emailHash'),json_extract(value,'$.channel'),? FROM json_each(?)`).bind(actorTime,batch))
  statements.push(db.prepare(`DELETE FROM st_cart_recovery WHERE email_hash IN (
   SELECT json_extract(value,'$.emailHash') FROM json_each(?)
   WHERE json_extract(value,'$.channel')='email')`).bind(batch))
  statements.push(db.prepare(`INSERT INTO st_customer_consents(id,email,channel,subscribed,source,policy_version,proof_json,created_at,seq)
   SELECT json_extract(value,'$.id'),json_extract(value,'$.email'),json_extract(value,'$.channel'),0,
    'shopify_csv','shopify-export',json_extract(value,'$.proof'),?,(SELECT COALESCE(MAX(seq),0) FROM st_customer_consents)+row_number() OVER(ORDER BY key)
   FROM json_each(?) WHERE json_extract(value,'$.repair') IS NULL`).bind(actorTime,batch))
 }
 return statements
}
