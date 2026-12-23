import { digest } from './access'
import { balanceBusinessRecords } from './customers/balances'
import { customerBusinessRecords } from './customers'
import { historyBusinessRecords } from './customers/order-history'
import { privacyBusinessRecords } from './customers/privacy'
import { reviewBusinessRecords } from './reviews/store'

type Row = Record<string, unknown>
/** What a shop brought in or gathered besides its own orders, one readable row
 * per person, past order or review, so another service can take it over. */
export const leavingColumns: Record<string, string[]> = {
 'customer-book': ['email', 'name', 'tags', 'emailMarketing', 'emailMarketingAt', 'smsMarketing', 'smsMarketingAt', 'goodwillCreditCents', 'giftBalanceCents', 'addresses'],
 'past-orders': ['source', 'recordId', 'email', 'createdAt', 'status', 'paid', 'currency', 'totalCents', 'shippingCents', 'taxCents', 'discountCents', 'refundedCents', 'shippingDetails', 'lines', 'refunds', 'shipment'],
 reviews: ['productId', 'rating', 'title', 'body', 'reviewerName', 'reviewerEmail', 'date', 'reply', 'shown', 'verifiedPurchase', 'source', 'sourceId', 'media'],
}
async function book(db: D1Database): Promise<Row[]> {
 const [directory, privacy, balances] = await Promise.all([customerBusinessRecords(db), privacyBusinessRecords(db), balanceBusinessRecords(db)])
 const profiles = new Map(directory.profiles.map(profile => [profile.id, profile.value]))
 const refused = new Set((privacy.suppressions as any[]).map(row => `${row.email_hash}\0${row.channel}`))
 const latest = new Map<string, any>()
 for (const row of (privacy.history as any[]).sort((a, b) => a.seq - b.seq)) latest.set(`${row.email}\0${row.channel}`, row)
 const accounts = new Map((balances.accounts as any[]).map(row => [row.id, row.email])), held = new Map<string, number>()
 for (const entry of balances.ledger as any[]) {
  const key = `${accounts.get(entry.account_id)}\0${entry.kind}`
  held.set(key, (held.get(key) ?? 0) + entry.amount_cents)
 }
 const addresses = new Map<string, unknown[]>()
 for (const row of directory.addresses) addresses.set(row.email, [...addresses.get(row.email) ?? [], row.value])
 const owners = new Map((directory.emails as { email: string; customerId: string }[]).map(row => [row.email, row.customerId]))
 // A newsletter reader or a credit holder counts even without a customer profile.
 const people = new Set<string>([...owners.keys(), ...(privacy.history as any[]).map(row => row.email), ...[...accounts.values()].filter(Boolean)])
 // A refusal always wins; a mailbox nobody asked stays unknown, never subscribed.
 return Promise.all([...people].sort().map(async email => {
  const hash = await digest(email), profile = profiles.get(owners.get(email))
  const choice = (channel: string) => {
   const row = latest.get(`${email}\0${channel}`)
   return { state: refused.has(`${hash}\0${channel}`) ? 'unsubscribed' : row?.subscribed ? 'subscribed' : 'unknown', at: row?.created_at }
  }
  const mail = choice('email'), sms = choice('sms')
  return { email, name: profile?.name, tags: profile?.tags, emailMarketing: mail.state, emailMarketingAt: mail.at, smsMarketing: sms.state, smsMarketingAt: sms.at,
   goodwillCreditCents: held.get(`${email}\0credit`) ?? 0, giftBalanceCents: held.get(`${email}\0gift`) ?? 0, addresses: addresses.get(email) }
 }))
}
export async function leavingRows(db: D1Database, kind: string): Promise<Row[]> {
 if (kind === 'customer-book') return book(db)
 if (kind === 'past-orders') return (await historyBusinessRecords(db)).map(({ email, value }) => ({ ...value, source: value.source.system, recordId: value.source.recordId, email,
  refundedCents: value.refunds.filter(refund => refund.status === 'succeeded').reduce((sum, refund) => sum + refund.amountCents, 0) }))
 return (await reviewBusinessRecords(db)).reviews.map(({ product_id, source, source_id, reviewer_email, value }) => ({ ...value, productId: product_id, reviewerEmail: reviewer_email, source, sourceId: source_id,
  shown: value.sourceModeration ? value.sourceModeration.published : value.status === undefined || value.status === 'approved' }))
}
