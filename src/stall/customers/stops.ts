// Who said stop to letters. Each stop is a row of the consent history: a yes the person took back, the link in a letter,
// an owner's list, what an agent carried here and what the company's mail relay answered. A box nobody ever ticked
// holds letters back in this shop too, but it is no stop: it is neither listed nor told to anyone.
import type { Bindings } from '../../auth.server'
import { digest, systemAudit } from '../access'
import { relayStops, stopAddress, stopTime, STOPS_AT_ONCE, type Stop } from './company-stops'

export const policy = `COALESCE((SELECT json_extract(value_json,'$.policyVersion') FROM st_customer_privacy_config WHERE id=1),'1')`
const relaySaid = 'The company’s mail relay'
const ways: Record<string, string> = {
 account: 'Stall, email switched off in the customer account', checkout: 'Stall, email switched off at checkout',
 newsletter: 'Stall, email switched off in the newsletter form', contact: 'Stall, email switched off in the contact form',
 popup: 'Stall, email switched off in the shop pop-up', checkout_recovery_unsubscribe: 'Stall, the stop link in a basket reminder',
 import_unsubscribed: 'Stall, an owner’s list of unsubscribed customers',
}
const yes = (email: string) => `FROM st_customer_consents y WHERE y.email=${email} AND y.channel='email' AND y.subscribed=1`
/** A row `c` that says stop and that no later yes has lifted. */
const saidBy = (c: string) => `${c}.channel='email' AND ${c}.subscribed=0 AND NOT EXISTS(SELECT 1 ${yes(c + '.email')} AND y.seq>${c}.seq)
 AND (${c}.source IN ('stop','relay','import_unsubscribed','checkout_recovery_unsubscribe')
  OR (${c}.source IN ('account','checkout','newsletter','contact','popup') AND EXISTS(SELECT 1 ${yes(c + '.email')} AND y.seq<${c}.seq)))`
/** An owner's list names no day, and a box left empty in a form again says nothing new. Neither makes a stop that stands a later one. */
const said = `${saidBy('c')} AND NOT (c.source IN ('import_unsubscribed','checkout','newsletter','contact','popup')
  AND EXISTS(SELECT 1 FROM st_customer_consents b WHERE b.email=c.email AND b.seq<c.seq AND ${saidBy('b')}))`
/** One row for each person who stands stopped. SQLite takes the other columns from the row with the latest time: when and where they last said it. */
const standing = (where = '') => `SELECT MAX(COALESCE(json_extract(c.proof_json,'$.at'),c.created_at)) AS at,c.seq,c.id,c.email,c.source,
 json_extract(c.proof_json,'$.source') AS told_as FROM st_customer_consents c WHERE ${said} ${where} GROUP BY c.email`
type Row = { seq: number; id: string; email: string; source: string; told_as: string | null; at: string }
const view = ({ email, at, source, told_as }: Row): Stop => ({ email, at, said_to: told_as ?? ways[source] })
/** Every row that turned email off shares its moment with the one-way mark it wrote. A mark without such a row has lost its address. */
const unnamed = `FROM st_customer_suppressions s WHERE s.channel='email'
 AND s.created_at NOT IN (SELECT created_at FROM st_customer_consents WHERE channel='email' AND subscribed=0)`

export async function stopOf(db: D1Database, email: string) {
 const row = await db.prepare(standing('AND c.email=?')).bind(email.toLowerCase()).first<Row>()
 return row && view(row)
}

const field = (name: string) => `json_extract(j.value,'$.${name}')`
type Given = { id: string; email: string; hash: string; recorded: string; proof: object }
const append = (db: D1Database, source: 'stop' | 'relay', rows: string, where = '1') => db.prepare(`INSERT INTO st_customer_consents
 SELECT ${field('id')},${field('email')},'email',0,?,${policy},${field('proof')},${field('recorded')},
  (SELECT COALESCE(MAX(seq),0) FROM st_customer_consents)+j.key+1 FROM json_each(?) j WHERE ${where}`).bind(source, rows)

// An erased person has a mark and no history. The mark already holds, and their address is not written down again.
const markOnly = `(EXISTS(SELECT 1 FROM st_customer_suppressions s WHERE s.email_hash=${field('hash')} AND s.channel='email')
  AND NOT EXISTS(SELECT 1 FROM st_customer_consents c WHERE c.email=${field('email')} AND c.channel='email'))`
const held = `(EXISTS(SELECT 1 FROM st_customer_consents c WHERE c.email=${field('email')} AND ${said}) OR ${markOnly})`
const yesAt = `(SELECT MAX(COALESCE(json_extract(y.proof_json,'$.at'),y.created_at)) ${yes(field('email'))})`

/** Said after the stop that stands, so a yes given to another tool in between ends too. Not when nobody named the day, nor when the same words come again. */
const later = `(${field('given')} IS NOT NULL AND ${field('at')}>(SELECT at FROM (${standing(`AND c.email=${field('email')}`)}))
  AND NOT EXISTS(SELECT 1 FROM st_customer_consents c WHERE c.email=${field('email')} AND ${said} AND json_extract(c.proof_json,'$.given')=${field('given')}))`

/** `given` is the time as it was given, when `at` had to stop at now: today as a day would be later at each repeat. Null when nobody named one. */
type GivenStop = Stop & { given?: string | null }
/** Record stops said elsewhere. Only ever adds: a later stop is a new row, the same or an earlier one is none, and a yes given here after `at` stays. */
export async function addStops(env: Bindings, stops: readonly GivenStop[], source: 'stop' | 'relay', reference: string, write: (statements: D1PreparedStatement[]) => Promise<unknown>) {
 await nameOldStops(env)
 const recorded = new Date().toISOString(), verification = source === 'stop' ? 'carried_by_agent' : 'mail_relay'
 const rows: Given[] = await Promise.all(stops.map(async ({ email, at, said_to, given = at }) => ({ id: crypto.randomUUID(), email, hash: await digest(email), at, given, recorded,
  proof: { source: said_to, at, reference, verification, ...(given && given !== at ? { given } : {}) } })))
 const given = JSON.stringify(rows), added = `EXISTS(SELECT 1 FROM st_customer_consents n WHERE n.id=${field('id')})`
 await write([
  append(env.DB, source, given, `(NOT ${held} OR ${later}) AND COALESCE(${yesAt},'')<=${field('at')}`),
  env.DB.prepare(`INSERT OR IGNORE INTO st_customer_suppressions SELECT ${field('hash')},'email',${field('recorded')} FROM json_each(?) j WHERE ${added}`).bind(given),
  // Held again at the moment of sending. Removing the reminder ends one that is already prepared or due.
  env.DB.prepare(`DELETE FROM st_cart_recovery WHERE email_hash IN (SELECT ${field('hash')} FROM json_each(?) j WHERE ${added})`).bind(given),
 ])
 const { results } = await env.DB.prepare(`SELECT ${field('email')} AS email,${added} AS added,CASE WHEN ${added} OR ${held} THEN NULL ELSE ${yesAt} END AS yes_at
  FROM json_each(?) j`).bind(given).all<{ email: string; added: number; yes_at: string | null }>()
 const taken = results.filter(row => row.added).length, newer_yes = results.flatMap(({ email, yes_at }) => yes_at ? [{ email, yes_at }] : [])
 return { taken, already: results.length - taken - newer_yes.length, newer_yes }
}

async function page(env: Bindings, since: string, without: readonly string[]) {
 await nameOldStops(env)
 // The mark names one row of the history. When that row is gone (an erasure, an older backup), start again: a repeat is safe, a gap is not.
 const [, seq, id] = /^(\d{1,15})\.(.+)$/.exec(since) ?? [null, '0', '']
 const [stops, newest, lost] = await env.DB.batch([
  env.DB.prepare(`SELECT * FROM (${standing()}) WHERE seq>COALESCE((SELECT seq FROM st_customer_consents WHERE seq=? AND id=?),0)
   AND email NOT IN (SELECT value FROM json_each(?)) ORDER BY seq LIMIT ?`).bind(Number(seq), id, JSON.stringify(without), STOPS_AT_ONCE + 1),
  env.DB.prepare('SELECT seq,id FROM st_customer_consents ORDER BY seq DESC LIMIT 1'),
  env.DB.prepare(`SELECT COUNT(*) AS n ${unnamed}`),
 ]) as [D1Result<Row>, D1Result<Row>, D1Result<{ n: number }>]
 const rows = stops.results.slice(0, STOPS_AT_ONCE), more = stops.results.length > rows.length
 return { rows, more, mark: markOf(more ? rows.at(-1) : newest.results[0]), address_unknown: lost.results[0].n }
}
const markOf = (row?: Pick<Row, 'seq' | 'id'> | null) => row ? `${row.seq}.${row.id}` : ''

/** The people who said stop, in the order this shop learned of them. */
export async function stopsSince(env: Bindings, since = '', without: readonly string[] = []) {
 const { rows, ...rest } = await page(env, since, without)
 return { stops: rows.map(view), ...rest }
}

const saved = async <T>(db: D1Database, key: string) => {
 const row = await db.prepare('SELECT value_json FROM st_operations WHERE key=?').bind(key).first<{ value_json: string }>()
 return row && JSON.parse(row.value_json) as T
}
const save = (db: D1Database, key: string, value: object) => db.prepare(`INSERT INTO st_operations(key,value_json) VALUES(?,?)
 ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json`).bind(key, JSON.stringify(value))

/** The shop keeps an address as it was typed. Other tools and the relay know it by its one spelling. */
const spelled = (email: string) => stopAddress(email) ?? email

/** Tell the company's mail relay each stop heard here, from the first one on. A stop counts as told only once the relay has answered. */
export async function tellStops(env: Bindings) {
 const relay = relayStops(env)
 if (!relay) return
 await nameOldStops(env)
 // Another relay key or another installation starts from the first stop again. The relay takes a repeat without a change.
 const to = await digest(`${env.SESSION_SECRET}\nrelay\n${env.MAIL_RELAY_URL}\n${env.MAIL_API_KEY}`)
 const told = await saved<{ to: string; mark: string }>(env.DB, 'stops:told')
 let mark = told?.to === to ? told.mark : ''
 for (let more = true; more;) {
  if (mark === markOf(await env.DB.prepare('SELECT seq,id FROM st_customer_consents ORDER BY seq DESC LIMIT 1').first<Row>())) return
  const next = await page(env, mark, []), heard = next.rows.filter(row => row.source !== 'relay').map(({ email, at }) => ({ email: spelled(email), at }))
  if (heard.length && 'problem' in await relay.tell(heard)) return
  ;({ mark, more } = next)
  await save(env.DB, 'stops:told', { to, mark }).run()
 }
}

/** An erasure leaves only a one-way mark, so the relay hears this person's stop first. False when it did not answer. */
export async function tellBeforeErasure(env: Bindings, email: string) {
 const relay = relayStops(env)
 if (!relay) return true
 await nameOldStops(env)
 const stop = await env.DB.prepare(standing('AND c.email=?')).bind(email).first<Row>()
 return !stop || stop.source === 'relay' || !('problem' in await relay.tell([{ email: spelled(email), at: stop.at }]))
}

/** A stop of an erased person is not written down here again, so the relay hears it at once. False when it did not answer. */
export async function tellForErased(env: Bindings, stops: readonly Stop[]) {
 const relay = relayStops(env)
 if (!relay || !stops.length) return true
 const given = JSON.stringify(await Promise.all(stops.map(async ({ email, at }) => ({ email, at, hash: await digest(email) }))))
 const { results } = await env.DB.prepare(`SELECT ${field('email')} AS email,${field('at')} AS at FROM json_each(?) j
  WHERE ${markOnly}`).bind(given).all<{ email: string; at: string }>()
 return !results.length || !('problem' in await relay.tell(results))
}

/** Keep what the relay said about these people. A day it does not name counts as now, but never as later than a stop that stands. */
export function learnStops(env: Bindings, stops: readonly { email: string; at: string | null }[]) {
 const now = Date.now()
 return addStops(env, stops.map(({ email, at }) => ({ email: email.toLowerCase(), at: stopTime(at, now) ?? new Date(now).toISOString(), given: at, said_to: relaySaid })), 'relay', '',
  statements => env.DB.batch([...statements, systemAudit(env.DB, 'mail-relay', 'customer.stops-learned', 'scheduler')]))
}

/** Before letters go out: who of these the relay will refuse. Without an answer the send itself is still refused there. */
export async function askRelay(env: Bindings, emails: readonly string[]) {
 const relay = relayStops(env), answer = relay && emails.length ? await relay.ask([...new Set(emails.map(spelled))]) : undefined
 if (!answer || 'problem' in answer) return new Set<string>()
 const at = (email: string) => answer.stopped.get(spelled(email))
 const stopped = new Set(emails.filter(email => at(email) !== undefined))
 if (stopped.size) await learnStops(env, [...stopped].map(email => ({ email, at: at(email)! })))
 return stopped
}

/** The relay refused a mail because of a stop, but not since when. Ask it for the day, so that a newer yes given here stays. */
export async function learnRefusal(env: Bindings, email: string) {
 if (!(await askRelay(env, [email])).size) await learnStops(env, [{ email, at: null }])
}

/** Once: earlier versions kept two stops without saying so. An imported `unsubscribed` looked like `unknown`, and a refusal by the relay left only a mark. */
async function nameOldStops(env: Bindings) {
 if (await saved(env.DB, 'stops:named')) return
 const work: D1PreparedStatement[] = []
 const hashed = <T extends { email: string }>(rows: T[]) => Promise.all(rows.map(async row => ({ ...row, hash: await digest(row.email) })))
 const imported = await hashed((await env.DB.prepare(`SELECT id,email,created_at AS at FROM st_customer_consents WHERE channel='email' AND source='import' AND subscribed=0 AND proof_json IS NULL
  AND created_at IN (SELECT created_at FROM st_customer_suppressions WHERE channel='email')`).all<{ id: string; email: string; at: string }>()).results)
 for (let i = 0; i < imported.length; i += STOPS_AT_ONCE) work.push(env.DB.prepare(`UPDATE st_customer_consents SET source='import_unsubscribed' WHERE id IN (
  SELECT ${field('id')} FROM json_each(?) j JOIN st_customer_suppressions s ON s.email_hash=${field('hash')} AND s.channel='email' AND s.created_at=${field('at')})`)
  .bind(JSON.stringify(imported.slice(i, i + STOPS_AT_ONCE))))
 // An erasure marks both channels at one moment. Such a mark is never matched to an address again.
 const marks = new Map((await env.DB.prepare(`SELECT s.email_hash AS hash,s.created_at AS at ${unnamed}
  AND NOT EXISTS(SELECT 1 FROM st_customer_suppressions e WHERE e.email_hash=s.email_hash AND e.channel='sms' AND e.created_at=s.created_at)`).all<{ hash: string; at: string }>()).results.map(row => [row.hash, row.at]))
 if (marks.size) {
  const known = await hashed((await env.DB.prepare(`SELECT email FROM st_customer_emails UNION SELECT email FROM st_customer_consents
   UNION SELECT owner_email FROM st_shop_carts WHERE owner_email IS NOT NULL`).all<{ email: string }>()).results)
  const rows: Given[] = known.filter(({ hash }) => marks.has(hash)).map(({ email, hash }) => ({ id: crypto.randomUUID(), email, hash, recorded: marks.get(hash)!,
   proof: { source: relaySaid, at: marks.get(hash)!, reference: '', verification: 'mail_relay' } }))
  for (let i = 0; i < rows.length; i += STOPS_AT_ONCE) work.push(append(env.DB, 'relay', JSON.stringify(rows.slice(i, i + STOPS_AT_ONCE))))
 }
 await env.DB.batch([...work, save(env.DB, 'stops:named', { at: new Date().toISOString() })])
}
