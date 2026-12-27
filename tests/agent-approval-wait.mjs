// How long a person has to answer a held request, proved on the built Worker.
// The clock each request carries is moved; nothing waits. Every case records
// its outcome, so a failing run shows the whole table at once.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { accessToken, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { deliverWebhook, purchase } from './api/network.mjs'

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
const write = args => ({ ...args, idempotency_key: randomUUID() })

export async function checkApprovalWait({ shop, stock, edge, secret, sku, context, settings, product, run, sale, policy, renew }, time, duringStockRead) {
 const start = time.now, outcomes = {}
 const published = await run('catalog.prepare', write({ sku, name: product.name, description: product.description, unitCents: product.unitCents }))
 await run('catalog.publish', write(published))
 const paid = await purchase(shop, edge, { skus: [sku], quantities: [2] })
 await deliverWebhook(shop, secret, edge.pay(paid.session.id))
 const names = ['minutes', 'day', 'month', 'late', 'no', 'quick', 'consent', 'agent', 'key', 'forbidden', 'changed', 'moved', 'paused', 'stopped', 'unpaired']
 const orders = {}
 for (const name of names) orders[name] = await sale()
 const orderRow = async id => (await shop.api('/api/stall/orders')).orders.find(order => order.id === id)
 // A goodwill refund needs a shipped order.
 const packed = await shop.command('shipment.prepare', { orderId: paid.orderId, revision: (await orderRow(paid.orderId)).revision, reference: 'Sent', lines: [{ sku, quantity: 2 }] })
 await shop.command('shipment.approve', { orderId: paid.orderId, revision: packed.revision })
 const sent = stock.shipments.size
 const parcels = async name => {
  const { reservation } = await orderRow(orders[name].id)
  return [...stock.shipments.values()].filter(shipment => shipment.orderId === reservation.id).length
 }

 const quick = randomUUID(), clerk = randomUUID(), other = randomUUID()
 const held = wait => ({ do: 'approval', approver: ['sponsor'], wait })
 const scoped = [{ id: 'short', class: 'external', agent: quick, ...held('PT1H') }, { id: 'refund', class: 'standard', agent: clerk, ...held('P30D') }]
 const rules = [{ id: 'dispatch', class: 'external', ...held('P30D') }, ...scoped]
 await policy(rules)

 // Each call carries its own five-minute bearer and consent, as a Business issues them.
 const bearer = claims => accessToken(context, { scope: 'fulfillment:dispatch', consent: randomUUID(), ...claims })
 const as = agent => ({ act: { sub: agent, name: 'Another agent', specialist: context.surface.specialist } })
 const call = async (name, args, claims) => {
  const response = await shop.request('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
   headers: { accept: 'application/json, text/event-stream', authorization: 'Bearer ' + await bearer(claims) } })
  return { status: response.status, ...await response.json() }
 }
 const hold = async (name, args, claims = {}) => {
  const answer = await call(name, args, claims)
  assert.equal(answer.result?._meta['com.runeditrun/error']?.code, 'approval_required', JSON.stringify(answer))
  const { id } = answer.result._meta['com.runeditrun/error'].approval
  const path = '/agents/api/approvals/' + id
  const { approval } = await shop.api(path)
  const choice = { revision: approval.revision, summary_sha256: approval.summary_sha256 }
  const decide = async action => {
   const response = await shop.request(`${path}/${action}`, { method: 'POST', body: choice })
   const body = await response.json(), view = body.approval ?? body.error ?? body
   return [view.state, view.code].filter(Boolean).join(':') || String(response.status)
  }
  // The same call and idempotency key under a later bearer, with a consent of its own.
  const { jti: _jti, exp: _exp, consent: _consent, ...later } = claims
  const poll = async () => {
   const answer = await call(name, args, later)
   const meta = answer.result?._meta ?? {}, error = meta['com.runeditrun/error']
   const receipt = meta['com.runeditrun/receipt'], waiting = meta['com.runeditrun/approval'] ?? error?.approval
   if (receipt) return { is: receipt.approval_id === id ? 'receipt' : 'another receipt', receipt, content: answer.result.structuredContent }
   return { is: waiting?.id === id && (!error || error.code === 'approval_required') ? 'same request' : error?.code ?? answer.error?.data?.code ?? String(answer.status) }
  }
  return { expires: Date.parse(approval.expires_at), approve: () => decide('approve'), reject: () => decide('reject'), poll }
 }
 const dispatch = (order, claims) => hold('stall.shipment.dispatch', write({ orderId: orders[order].id, revision: orders[order].revision }), claims)

 const consent = randomUUID(), jti = randomUUID(), exp = Math.floor(time.now / 1000) + 300
 const waiting = {
  minutes: await dispatch('minutes'), day: await dispatch('day'), month: await dispatch('month'), late: await dispatch('late'), no: await dispatch('no'),
  quick: await dispatch('quick', as(quick)), consent: await dispatch('consent', { consent }), agent: await dispatch('agent', as(other)),
  key: await dispatch('key', { jti, exp }), forbidden: await dispatch('forbidden'), changed: await dispatch('changed'), moved: await dispatch('moved'),
 }
 const { id: paidId } = await orderRow(paid.orderId)
 const money = await hold('stall.refund.prepare', write({ orderId: paidId, revision: (await orderRow(paidId)).revision, amountCents: 500, reason: 'Late delivery' }),
  { scope: 'refunds:prepare', ...as(clerk) })
 outcomes['days to answer'] = (waiting.month.expires - start) / DAY
 outcomes['hours to answer under a one-hour company rule'] = (waiting.quick.expires - start) / HOUR
 outcomes['advertised bearer seconds'] = (await shop.api('/.well-known/oauth-protected-resource/mcp', undefined, { as: '' })).bearer_max_lifetime_seconds ?? null

 // A later day: the owner signs in again and the Business renews its policy.
 const day = async elapsed => {
  time.now = start + elapsed
  await shop.db.prepare('UPDATE oa_sessions SET expires_at=?').bind(time.now + DAY).run()
  await renew()
 }

 await day(6 * MINUTE)
 outcomes['6 minutes: later key before the yes'] = (await waiting.minutes.poll()).is
 outcomes['6 minutes: yes'] = await waiting.minutes.approve()
 outcomes['6 minutes: second yes'] = await waiting.minutes.approve()
 const first = await waiting.minutes.poll(), again = await waiting.minutes.poll()
 outcomes['6 minutes: later key after the yes'] = [first.is, again.is]
 assert.deepEqual(again.receipt, first.receipt)
 outcomes['6 minutes: parcels'] = await parcels('minutes')
 outcomes['no, then yes'] = [await waiting.no.reject(), await waiting.no.approve()]

 await day(25 * HOUR)
 outcomes['25 hours: two yeses at once'] = (await Promise.all([waiting.day.approve(), waiting.day.approve()])).includes('executed')
 outcomes['25 hours: a third yes'] = await waiting.day.approve()
 outcomes['25 hours: parcels'] = await parcels('day')
 outcomes['one-hour company rule'] = await waiting.quick.approve()
 const iat = Math.floor(time.now / 1000)
 const revocation = await signJws(context.signer.privateKey, context.signer.kid, 'rer-agent-access-revocation+jwt', { iss: context.signer.issuer, aud: shop.origin,
  installation_id: context.signer.installationId, business: context.business, token_id: jti, token_exp: exp, iat, exp: iat + 200 })
 outcomes['revoked key: accepted after it expired'] = (await shop.request('/api/rer/agent-access/revoke', { method: 'POST', as: '', body: { revocation } })).status
 outcomes['revoked key'] = await waiting.key.approve()
 await policy(rules, { revoked: { agents: [other], consents: [consent] } })
 outcomes['revoked consent'] = await waiting.consent.approve()
 outcomes['revoked agent'] = await waiting.agent.approve()
 await policy([{ id: 'no-dispatch', class: 'external', do: 'blocked' }, ...scoped])
 outcomes['policy now forbids'] = await waiting.forbidden.approve()
 // The policy changed and still asks for this yes.
 await policy([...rules, { id: 'no-deletion', class: 'destructive', do: 'blocked' }])
 outcomes['policy changed and still asks'] = await waiting.changed.approve()
 outcomes['policy changed: parcels'] = await parcels('changed')
 // A policy that changes while the approved parcel is being made still stops it.
 let change = () => policy(rules)
 duringStockRead(async () => { const now = change; change = undefined; await now?.() })
 outcomes['policy changes during the approved run'] = await waiting.moved.approve()
 duringStockRead(undefined)

 await day(29 * DAY)
 outcomes['29 days: later key before the yes'] = (await waiting.month.poll()).is
 outcomes['29 days: yes'] = await waiting.month.approve()
 outcomes['29 days: second yes'] = await waiting.month.approve()
 outcomes['29 days: later key after the yes'] = (await waiting.month.poll()).is
 outcomes['29 days: parcels'] = await parcels('month')
 // Money: the yes lets the agent draft one refund; a person pays it, and two presses pay it once.
 outcomes['refund draft: two yeses at once'] = (await Promise.all([money.approve(), money.approve()])).includes('executed')
 const draft = await money.poll()
 if (draft.content) {
  const payload = { orderId: paidId, revision: draft.content.revision, refundId: draft.content.refundId }
  const pay = () => shop.request('/api/stall/commands', { method: 'POST', body: { type: 'refund.approve', payload } })
  await Promise.all([pay(), pay()])
  await pay()
 }
 outcomes['refund draft: third yes'] = await money.approve()
 outcomes['refund draft: later key'] = (await money.poll()).is
 outcomes['refund drafts on the order'] = (await orderRow(paidId)).refunds.map(refund => refund.status)
 outcomes['refunds paid'] = edge.refunds.size

 await day(31 * DAY)
 outcomes['31 days: yes'] = await waiting.late.approve()
 outcomes['31 days: later key'] = (await waiting.late.poll()).is
 const fresh = await dispatch('paused')
 await policy(rules, { paused: true })
 outcomes['Business pause'] = await fresh.approve()
 const desk = async () => (await shop.api('/api/stall/state')).agentsPaused
 outcomes['the desk says that agents are paused'] = await desk()
 await policy(rules)
 outcomes['and no longer after the pause'] = await desk()
 outcomes['yes after the pause ended'] = await fresh.approve()
 const stopped = await dispatch('stopped')
 await shop.db.prepare('UPDATE bs_settings SET stopped=1 WHERE singleton=1').run()
 outcomes['Stop'] = await stopped.approve()
 await shop.db.prepare('UPDATE bs_settings SET stopped=0 WHERE singleton=1').run()
 outcomes['yes after Stop'] = await stopped.approve()
 const unpaired = await dispatch('unpaired')
 const at = Math.floor(time.now / 1000)
 await shop.api('/api/rer/business-settings', { settings: await settings({ detached: true, rev: 2, iat: at, exp: at + 300 }) }, { as: '' })
 outcomes['unpaired'] = await unpaired.approve()
 for (const name of ['late', 'no', 'quick', 'consent', 'agent', 'key', 'forbidden', 'moved', 'paused', 'stopped', 'unpaired'])
  assert.equal(await parcels(name), 0, name + ' ' + JSON.stringify(outcomes))
 outcomes['approved parcels in all'] = stock.shipments.size - sent

 assert.deepEqual(outcomes, {
  'days to answer': 30,
  'hours to answer under a one-hour company rule': 1,
  'advertised bearer seconds': 86400,
  '6 minutes: later key before the yes': 'same request',
  '6 minutes: yes': 'executed',
  '6 minutes: second yes': 'executed',
  '6 minutes: later key after the yes': ['receipt', 'receipt'],
  '6 minutes: parcels': 1,
  'no, then yes': ['rejected', 'rejected'],
  '25 hours: two yeses at once': true,
  '25 hours: a third yes': 'executed',
  '25 hours: parcels': 1,
  'one-hour company rule': 'approval_expired',
  'revoked key: accepted after it expired': 200,
  'revoked key': 'refused:approval_authority_lost',
  'revoked consent': 'refused:approval_authority_lost',
  'revoked agent': 'refused:approval_authority_lost',
  'policy now forbids': 'refused:policy_blocked',
  'policy changed and still asks': 'executed',
  'policy changed: parcels': 1,
  'policy changes during the approved run': 'refused:changed',
  '29 days: later key before the yes': 'same request',
  '29 days: yes': 'executed',
  '29 days: second yes': 'executed',
  '29 days: later key after the yes': 'receipt',
  '29 days: parcels': 1,
  'refund draft: two yeses at once': true,
  'refund draft: third yes': 'executed',
  'refund draft: later key': 'receipt',
  'refund drafts on the order': ['succeeded'],
  'refunds paid': 1,
  '31 days: yes': 'approval_expired',
  '31 days: later key': 'approval_expired',
  'Business pause': 'refused:approval_authority_lost',
  'the desk says that agents are paused': true,
  'and no longer after the pause': false,
  'yes after the pause ended': 'refused:approval_authority_lost',
  'Stop': 'refused:sponsor_unavailable',
  'yes after Stop': 'refused:sponsor_unavailable',
  'unpaired': 'refused:sponsor_unavailable',
  'approved parcels in all': 4,
 })
}
