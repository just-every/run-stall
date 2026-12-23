// A person who said stop: in this shop, to another tool of the company, or to its mail relay. Only the network edge is faked.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { archive, installation, restore } from './harness.mjs'
import { publish, stripeEdge } from './network.mjs'
import { checkStoppedBuyerMail, cups } from './stopped-buyer-mail.mjs'
import { volumeStock } from './volume-stock.mjs'

const day = 86_400_000
const hashOf = email => createHash('sha256').update(email).digest('hex')

/** The company's mail relay at its published address: it takes stops, says who stopped, and sends the rest. */
function mailRelay() {
 const relay = { up: true, told: [], asked: [], stopped: new Map(), refusing: new Set(), sent: [], tries: 0 }
 relay.handle = async request => {
  const url = new URL(request.url), body = await request.json()
  assert.equal(request.headers.get('authorization'), 'Bearer test-network-edge')
  if (url.pathname === '/api/managed-mail/outside/opt-outs') {
   relay.tries++
   if (!relay.up) return new Response('', { status: 503 })
   assert.ok(body.opt_outs.length > 0 && body.opt_outs.length <= 1000)
   relay.told.push(body.opt_outs)
   return Response.json({ invalid: [] })
  }
  if (url.pathname === '/api/managed-mail/outside/status') {
   if (!relay.up) return new Response('', { status: 503 })
   relay.asked.push(body.emails)
   const known = body.emails.filter(email => relay.stopped.has(email))
   return Response.json({ outside: 'on', opted_out: known, opt_outs: known.map(email => ({ email, at: relay.stopped.get(email) })), sends: [] })
  }
  assert.equal(url.pathname, '/api/managed-mail/send')
  if (relay.refusing.has(body.to)) return Response.json({ code: 'business_mail_recipient_opted_out' }, { status: 403 })
  relay.sent.push(body)
  return Response.json({ messageId: null }, { status: 202 })
 }
 return relay
}

export async function stopsJourney() {
 const relay = mailRelay(), stock = volumeStock(['MUG-BLUE', ...cups]), edge = stripeEdge({ forward: stock.forward }), secret = randomBytes(32).toString('hex')
 const settings = {
  outboundService: request => new URL(request.url).hostname === 'relay.example.test' ? relay.handle(request) : edge.handle(request),
  bindings: { PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop', STRIPE_SECRET_KEY: 'test-network-edge', STRIPE_WEBHOOK_SECRET: secret,
   MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: 'https://relay.example.test/api/managed-mail/send' },
 }
 const h = await installation(settings)
 let copy
 try {
  const agentOf = async (shop, choice) => {
   const { token, tools } = await shop.api('/api/stall/agent-token', choice)
   const rpc = async (method, params) => (await shop.request('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method, params },
    headers: { accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token } })).json()
   const call = async (name, args) => {
    const { result } = await rpc('tools/call', { name, arguments: args })
    assert.equal(result?.isError, false, JSON.stringify(result))
    return result.structuredContent
   }
   return { tools, rpc, read: since => call('stall.stops.read', since === undefined ? {} : { since }),
    take: (stops, since) => call('stall.stops.take', { stops, ...(since === undefined ? {} : { since }), idempotency_key: randomUUID() }) }
  }
  const minute = async () => assert.equal((await (await h.mf.getWorker()).scheduled({ scheduledTime: new Date(), cron: '* * * * *' })).outcome, 'ok')
  // The sign-in link reaches the shopper through the relay as well.
  const signIn = async name => {
   const email = name + '@example.test', as = await h.signIn(email)
   return { email, consent: emailMarketing => h.api('/api/stall/account/consent', { emailMarketing, smsMarketing: false }, { as }), allowed: async () => (await h.api('/api/stall/account/consent', undefined, { as })).emailMarketing, as }
  }
  Object.defineProperty(h.messages, 'findLast', { value: test => relay.sent.findLast(test) })
  const remind = async email => {
   const id = randomUUID(), now = Date.now()
   await h.db.batch([
    h.db.prepare("INSERT INTO st_shop_carts(id,owner_email,revision,value_json,updated_at) VALUES(?,?,'1','{\"lines\":[]}','2026-01-01')").bind(id, email),
    h.db.prepare("INSERT INTO st_cart_recovery(cart_id,cart_revision,email_hash,policy_version,snapshot_json,due_at,expires_at) VALUES(?,'1',?,'1','[]',?,?)").bind(id, hashOf(email), now - 1, now + 5 * day),
   ])
  }
  const reminders = email => relay.sent.filter(mail => mail.to === email && mail.subject === 'Your basket is waiting')
  const toldOf = email => relay.told.flat().filter(stop => stop.email === email)

  // The owner chooses this for one credential. It can carry stops and nothing else.
  await h.api('/api/stall/agent-token', { stops: 'yes' }, { status: 400 })
  const agent = await agentOf(h, { stops: true })
  assert.deepEqual(agent.tools, ['stall.catalog.list', 'stall.catalog.read', 'stall.stops.read', 'stall.stops.take'])
  assert.deepEqual((await h.api('/api/stall/agent-token')).grants.map(grant => [grant.reports, grant.stops]), [[false, true]])
  const { result: hello } = await agent.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  assert.match(hello.instructions, /stall tells the company’s mail relay/)
  assert.deepEqual(await agent.read(), { stops: [], mark: '', more: false, address_unknown: 0 })
  assert.deepEqual(await agent.take([]), { taken: 0, already: 0, newer_yes: [], unreadable: [] })

  // Each way of saying stop in this shop. A box that was never ticked holds letters back but is no stop.
  const sam = await signIn('sam'), box = await signIn('never-ticked')
  assert.equal(relay.sent.find(mail => mail.to === sam.email).kind, 'auth')
  await sam.consent(true); await box.consent(false)
  await remind('dana@example.test')
  await minute()
  const [letter] = reminders('dana@example.test')
  assert.ok(letter && !('kind' in letter), 'a reminder is a letter to the relay')
  assert.ok(relay.asked.flat().includes('dana@example.test'), 'the relay was asked first')
  assert.deepEqual(relay.told, [])
  relay.up = false
  await sam.consent(false)
  await h.api('/api/stall/cart/recovery/unsubscribe', { token: letter.text.match(/#unsubscribe-reminders=([a-f0-9]{64})/)[1] }, { as: '' })
  await h.api('/api/stall/customers/consent/import', { rows: [{ email: 'carl@example.test', channel: 'email', status: 'unsubscribed' }, { email: 'unknown@example.test', channel: 'email', status: 'unknown' }] })
  const own = await agent.read()
  assert.deepEqual(own.stops.map(({ email, said_to }) => [email, said_to]), [
   [sam.email, 'Stall, email switched off in the customer account'],
   ['dana@example.test', 'Stall, the stop link in a basket reminder'],
   ['carl@example.test', 'Stall, an owner’s list of unsubscribed customers'],
  ])
  assert.ok(own.stops.every(({ at }) => Date.now() - Date.parse(at) < 120_000) && !own.more && own.address_unknown === 0)
  assert.deepEqual(await agent.read(own.mark), { stops: [], mark: own.mark, more: false, address_unknown: 0 })

  // The relay hears each of them once, after it was away, with the time each was said.
  const tries = relay.tries
  await minute()
  assert.ok(relay.tries > tries && !relay.told.length)
  relay.up = true
  await minute(); await minute()
  assert.deepEqual(relay.told, [own.stops.map(({ email, at }) => ({ email, at }))])

  // A stop said elsewhere, in another spelling. The first record keeps its day and words, and `since` leaves out what was just given.
  const eve = 'eve@example.test', buoy = 'Buoy, the stop link in a message'
  const first = await agent.take([{ email: ' "Eve" <EVE@Example.test> ', at: '2026-02-01T09:00:00Z', said_to: buoy }, { email: 'not an address', at: '2026-02-01', said_to: buoy }], '')
  assert.deepEqual([first.taken, first.already, first.unreadable, first.stops, first.address_unknown], [1, 0, [{ row: 1, why: 'address' }], own.stops, 0])
  const again = await agent.take([{ email: 'Eve@example.test', at: '2026-01-31', said_to: 'Dial, a call' }], own.mark)
  assert.deepEqual([again.taken, again.already, again.stops, again.mark], [0, 1, [], first.mark])
  assert.deepEqual((await agent.read(own.mark)).stops, [{ email: eve, at: '2026-02-01T09:00:00.000Z', said_to: buoy }])
  assert.equal((await h.db.prepare("SELECT COUNT(*) AS n FROM st_audit WHERE action='customer.stops-taken' AND actor LIKE 'agent:stops.%'").first()).n, 2)
  await minute()
  assert.deepEqual(toldOf(eve), [{ email: eve, at: '2026-02-01T09:00:00.000Z' }])

  // She said yes to another tool in between and says stop again: that tool, with its old mark, and the relay hear the later time. Once, also when two agents bring it at the same moment.
  const stopAgain = [{ email: eve, at: '2026-03-08', said_to: 'Dial, a call' }], both = await Promise.all([agent.take(stopAgain), agent.take(stopAgain)])
  assert.deepEqual([both.map(answer => answer.taken).sort(), both.map(answer => answer.already).sort()], [[0, 1], [0, 1]])
  const heardAgain = await agent.read(first.mark)
  assert.deepEqual(heardAgain.stops, [{ email: eve, at: '2026-03-08T23:59:59.999Z', said_to: 'Dial, a call' }])
  // Today, given as a day, is one stop however often it comes.
  const today = [{ email: eve, at: new Date().toISOString().slice(0, 10), said_to: buoy }]
  assert.deepEqual([(await agent.take(today)).taken, (await agent.take(today)).taken, (await agent.take(stopAgain)).taken], [1, 0, 0])
  // The person's own switch counts as well. A list without days, or a box left empty at checkout, does not.
  await sam.consent(false)
  await h.api('/api/stall/checkout/consent', { emailMarketing: false, smsMarketing: false }, { as: sam.as })
  await h.api('/api/stall/customers/consent/import', { rows: ['carl@example.test', eve].map(email => ({ email, channel: 'email', status: 'unsubscribed' })) })
  assert.deepEqual((await agent.read(heardAgain.mark)).stops.map(({ email, said_to }) => [email, said_to]), [[eve, buoy], [sam.email, 'Stall, email switched off in the customer account']])
  await minute(); await minute()
  assert.deepEqual([eve, sam.email, 'carl@example.test'].map(email => toldOf(email).length), [2, 2, 1])

  // A yes given here after the stop stays. A stop said after that yes applies, and ends the reminder that was already due.
  const finn = await signIn('finn')
  await finn.consent(true)
  const late = await agent.take([{ email: finn.email, at: '2025-01-01', said_to: buoy }])
  assert.deepEqual([late.taken, late.newer_yes.map(row => row.email), await finn.allowed()], [0, [finn.email], true])
  await publish(h, 'MUG-BLUE', 'Blue ceramic mug', 2450)
  const basket = { storefront: true, customerEmail: finn.email, lines: [{ sku: 'MUG-BLUE', quantity: 1 }], reminderPolicyVersion: '1' }
  await h.api('/api/stall/cart?storefront=1', basket, { as: finn.as })
  await remind(finn.email)
  const said = new Date().toISOString()
  assert.equal((await agent.take([{ email: finn.email, at: said, said_to: 'Dial, a call with the owner' }])).taken, 1)
  assert.equal(await finn.allowed(), false)
  await minute()
  assert.deepEqual(reminders(finn.email), [])
  const { error } = await h.api('/api/stall/cart?storefront=1', basket, { as: finn.as, status: 403 })
  assert.ok(error.code === 'RECOVERY_CONSENT' && error.message.includes(said.slice(0, 10)) && error.message.includes('Dial, a call with the owner') && /No reminder will be sent/.test(error.message), error.message)

  // An apostrophe belongs to the address. The reminder that was due is not sent.
  const pat = "pat.o'brien@example.test"
  await remind(pat)
  const { taken, unreadable } = await agent.take([{ email: pat, at: said, said_to: buoy }])
  assert.deepEqual([taken, unreadable], [1, []])
  await minute()
  assert.deepEqual([reminders(pat), toldOf(pat)], [[], [{ email: pat, at: said }]])

  // The relay knows of a stop this shop never heard. It is kept with the relay's day and not told back.
  const gina = 'gina@example.test', heard = '2026-01-05T10:00:00.000Z', mark = (await agent.read()).mark
  relay.stopped.set(gina, heard)
  const hal = await signIn('hal')
  await hal.consent(true)
  relay.stopped.set(hal.email, heard)
  await remind(gina); await remind(hal.email)
  await minute()
  assert.deepEqual([reminders(gina), reminders(hal.email)], [[], []])
  assert.deepEqual((await agent.read(mark)).stops, [{ email: gina, at: heard, said_to: 'The company’s mail relay' }])
  assert.equal(await hal.allowed(), true, 'their newer yes stays on record')
  await minute()
  assert.deepEqual([toldOf(gina), toldOf(hal.email)], [[], []])
  // A refusal of the send itself is a stop as well.
  const iris = 'iris@example.test'
  relay.refusing.add(iris)
  await remind(iris); await minute()
  assert.equal((await agent.read(mark)).stops.at(-1).email, iris)
  assert.equal((await h.db.prepare("SELECT COUNT(*) AS n FROM st_cart_recovery WHERE email_hash=?").bind(hashOf(iris)).first()).n, 0)

  // The relay knows a domain by its one spelling, however this shop holds it.
  const jan = 'jan@köln.example', lea = 'lea@köln.example'
  relay.stopped.set('jan@xn--kln-sna.example', heard)
  await h.api('/api/stall/customers/consent/import', { rows: [{ email: lea, channel: 'email', status: 'unsubscribed' }] })
  await remind(jan); await minute()
  assert.ok(relay.asked.at(-1).includes('jan@xn--kln-sna.example'))
  assert.ok(!relay.sent.some(mail => /^jan@/.test(mail.to)))
  assert.deepEqual((await agent.read(mark)).stops.find(stop => stop.email === jan), { email: jan, at: heard, said_to: 'The company’s mail relay' })
  assert.deepEqual([toldOf(lea).length, toldOf('lea@xn--kln-sna.example').length], [0, 1])

  // Mail about their own order still goes to somebody who said stop.
  await checkStoppedBuyerMail({ shop: h, edge, secret, sent: relay.sent, email: eve })

  // After an erasure only a one-way mark is left. A stop that comes later does not bring the address back.
  const paul = 'paul@example.test'
  assert.equal((await agent.take([{ email: paul, at: '2026-04-01', said_to: buoy }], '')).taken, 1)
  relay.up = false
  assert.equal((await h.command('customer.erase', { email: paul, confirm: 'ERASE' }, { status: 503 })).error.code, 'RELAY_UNAVAILABLE')
  assert.ok((await agent.read()).stops.some(stop => stop.email === paul), 'nothing goes before the relay has the stop')
  relay.up = true
  await minute()
  await h.command('customer.erase', { email: paul, confirm: 'ERASE' })
  const erased = await agent.read()
  assert.ok(erased.address_unknown === 1 && !erased.stops.some(stop => stop.email === paul))
  // Only the relay can keep it for the other tools, so the call waits for its answer.
  relay.up = false
  const later = { stops: [{ email: paul, at: '2026-05-01', said_to: buoy }] }, { result: unheard } = await agent.rpc('tools/call', { name: 'stall.stops.take', arguments: { ...later, idempotency_key: randomUUID() } })
  assert.ok(unheard.isError && JSON.stringify(unheard).includes('relay_unavailable'), JSON.stringify(unheard))
  relay.up = true
  assert.equal((await agent.take(later.stops)).already, 1)
  assert.deepEqual(toldOf(paul).map(stop => stop.at.slice(0, 10)), ['2026-04-01', '2026-04-01', '2026-05-01'])
  assert.ok(!JSON.stringify(await archive(h)).includes(paul))
  assert.ok(!JSON.stringify((await h.db.prepare('SELECT * FROM st_customer_consents').all()).results).includes(paul))

  // A thousand old stops in one call. Pages never skip one, also when all were recorded in the same moment.
  const before = await agent.read(), old = Array.from({ length: 1000 }, (_, i) => ({ email: `old-${i}@example.test`, at: '2024-06-01', said_to: 'An old list' }))
  assert.deepEqual(await agent.take(old, before.mark).then(({ taken, stops, more }) => [taken, stops, more]), [1000, [], false])
  const one = await agent.read(''), two = await agent.read(one.mark), all = [...one.stops, ...two.stops]
  assert.deepEqual([one.stops.length, one.more, two.more], [1000, true, false])
  assert.deepEqual(all, [...before.stops, ...old.map(stop => ({ ...stop, at: '2024-06-01T23:59:59.999Z' }))])
  await minute(); await minute()
  assert.equal(relay.told.flat().filter(stop => stop.email.startsWith('old-')).length, 1000)
  // The erased person's row was the last one told, so the telling began again. A repeat always carries the same time, but for the two who said stop again.
  const repeats = relay.told.flat().filter(stop => stop.email !== paul)
  assert.equal(new Set(repeats.map(stop => stop.email + stop.at)).size, new Set(repeats.map(stop => stop.email)).size + 2)

  // A restored shop knows the same people.
  const lines = await archive(h)
  copy = await installation(settings)
  await restore(copy, lines)
  const carrier = await agentOf(copy, { stops: true }), { stops: kept, address_unknown } = await carrier.read(one.mark)
  assert.deepEqual([kept, address_unknown], [two.stops, 1])

  // A call that waits for the owner's approval keeps its addresses. An erasure closes that call, and the agent is told to send the other people's stops as new work.
  const { document } = await copy.api('/agents/api/policy'), gone = 'gone@example.test', held = { name: 'stall.stops.take', arguments: { stops: [{ email: gone, at: said, said_to: buoy }], idempotency_key: randomUUID() } }
  await copy.api('/agents/api/policy', { document: { ...document, rules: [{ id: 'hold', class: 'standard', do: 'approval', approver: ['role:owner'], wait: 'PT1H' }, ...document.rules] } }, { method: 'PUT' })
  assert.match(JSON.stringify(await carrier.rpc('tools/call', held)), /\/agents\/approvals\//)
  const waiting = async () => JSON.stringify((await copy.db.prepare('SELECT * FROM agent_door_approvals').all()).results).includes(gone)
  assert.equal(await waiting(), true)
  await copy.command('customer.erase', { email: gone, confirm: 'ERASE' })
  assert.equal(await waiting(), false)
  assert.match(JSON.stringify(await carrier.rpc('tools/call', held)), /send it without this person as new work.*subject_erased/)

  // A shop from before this version: an imported stop looked like an unknown, and a relay refusal had left only a mark.
  const past = '2025-11-02T08:00:00.000Z', [listed, refused, nobody] = ['listed@example.test', 'refused@example.test', 'nobody@example.test']
  const next = await agent.read(two.mark)
  await remind(refused)
  await h.db.batch([
   h.db.prepare("DELETE FROM st_operations WHERE key='stops:named'"),
   h.db.prepare("INSERT INTO st_customer_consents SELECT ?,?,'email',0,'import','1',NULL,?,MAX(seq)+1 FROM st_customer_consents").bind(randomUUID(), listed, past),
   ...[[listed, past], [refused, '2025-11-03T08:00:00.000Z'], [nobody, '2025-11-04T08:00:00.000Z']].map(([email, at]) => h.db.prepare("INSERT INTO st_customer_suppressions VALUES(?,'email',?)").bind(hashOf(email), at)),
  ])
  const named = await agent.read(next.mark)
  assert.deepEqual([named.stops, named.address_unknown], [[
   { email: listed, at: past, said_to: 'Stall, an owner’s list of unsubscribed customers' },
   { email: refused, at: '2025-11-03T08:00:00.000Z', said_to: 'The company’s mail relay' }], 2])
  assert.ok(!all.some(stop => [box.email, 'unknown@example.test'].includes(stop.email)) && !relay.told.flat().some(stop => [box.email, 'unknown@example.test'].includes(stop.email)))
 } finally { await copy?.close(); await h.close() }
}
