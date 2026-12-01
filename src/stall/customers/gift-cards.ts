import type { Bindings } from '../../auth.server'
import { commit,current,digest,live } from '../access'
import { signature } from '../headless/crypto'
import { fail,integer,requirePerson,text,type Actor,type Order,type Refund } from '../model'

export type GiftCardPayment = { cardId:string; lastFour:string; amountCents:number }
const balance = 'c.issued_cents+COALESCE((SELECT SUM(e.amount_cents) FROM st_gift_card_entries e WHERE e.card_id=c.id),0)'
const fields = `c.id,c.last_four AS lastFour,c.issued_cents AS issuedCents,c.issued_at AS issuedAt,${balance} AS balanceCents`
type Card = {id:string;lastFour:string;issuedCents:number;balanceCents:number;issuedAt:string}
type IssuedCard = Card & {codeHash:string;reason:string;issuedBy:string}

export async function giftCardHash(value:unknown) {
 const code=text(value,'Gift card code',48).toUpperCase().replaceAll('-','')
 if(!/^GC[0-9A-F]{32}$/.test(code))fail('GIFT_CARD_INVALID','This gift card code is not available.',400)
 return digest(code)
}

export async function giftCardQuote(db:D1Database,hash:string,totalCents:number):Promise<GiftCardPayment> {
 const card=await db.prepare(`SELECT ${fields} FROM st_gift_cards c WHERE code_hash=?`).bind(hash).first<Card>()
 if(!card)fail('GIFT_CARD_INVALID','This gift card code is not available.',400)
 if(card.balanceCents<=0)fail('GIFT_CARD_EMPTY','This gift card has no available balance.')
 // Stripe requires at least 50 USD cents when an external payment is due.
 const amountCents=card.balanceCents>=totalCents?totalCents:Math.min(card.balanceCents,totalCents-50)
 if(amountCents<=0)fail('GIFT_CARD_MINIMUM','This order cannot use the card and meet the minimum card payment.')
 return {cardId:card.id,lastFour:card.lastFour,amountCents}
}

export const payableCents=(order:Order)=>order.totalCents-(order.giftCard?.amountCents??0)

function entry(db:D1Database,order:Order,kind:'hold'|'release'|'refund',eventId:string,amountCents:number) {
 return db.prepare('INSERT INTO st_gift_card_entries(kind,event_id,card_id,order_id,amount_cents,created_at) VALUES(?,?,?,?,?,?)')
  .bind(kind,eventId,order.giftCard!.cardId,order.id,amountCents,new Date().toISOString())
}

export function holdGiftCard(db:D1Database,order:Order) {
 return order.giftCard?[entry(db,order,'hold',order.id,-order.giftCard.amountCents)]:[]
}

export function releaseGiftCard(db:D1Database,order:Order) {
 return order.giftCard?[entry(db,order,'release',order.id,order.giftCard.amountCents)]:[]
}

export function refundGiftCard(db:D1Database,order:Order,refund:Refund) {
 return refund.status==='succeeded'&&refund.giftCardCents?[entry(db,order,'refund',refund.id,refund.giftCardCents)]:[]
}

async function issue(env:Bindings,actor:Actor,p:any) {
 if(Object.keys(p).some(key=>!['currency','confirmed','commandId','amountCents','reason'].includes(key)))fail('INPUT','Supply only the reviewed gift card issuance.',400)
 if(p.currency!=='usd'||p.confirmed!==true)fail('INPUT','Approve the exact gift card amount in USD before issuing.',400)
 const id=text(p.commandId,'Issuance command ID',36)
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))fail('INPUT','Use a random UUID for the issuance command.',400)
 const amount=integer(p.amountCents,'Gift card amount in cents',1),reason=text(p.reason,'Issuance reason',500)
 // The original issuer can retry a lost response. Only the verifier is stored.
 const value=(await signature(env.SESSION_SECRET,0,`stall.gift-card.v1:${id}:${actor.id}`)).split('v1=')[1].slice(0,32).toUpperCase()
 const code='GC-'+value.match(/.{8}/g)!.join('-'),hash=await giftCardHash(code)
 const at=new Date().toISOString()
 await commit(env.DB,actor,[
  env.DB.prepare('INSERT INTO st_gift_cards VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(id,hash,value.slice(-4),amount,reason,actor.id,at),
  env.DB.prepare(`INSERT INTO st_audit SELECT ?,?,?,?,? WHERE changes()=1`).bind(crypto.randomUUID(),id,actor.id,'gift-card.issued',at),
 ])
 const found=await env.DB.prepare(`SELECT ${fields},code_hash AS codeHash,reason,issued_by AS issuedBy FROM st_gift_cards c WHERE id=?`).bind(id).first<IssuedCard>()
 if(!found||found.issuedBy!==actor.id||found.issuedCents!==amount||found.reason!==reason||found.codeHash!==hash)fail('COMMAND_REUSED','This issuance command is already recorded.')
 await live(env,actor)
 const {codeHash,issuedBy,...card}=found
 return {...card,code,currency:'usd'}
}

export async function giftCardRecords(db:D1Database) {
 const [cards,entries]=await db.batch([
  db.prepare(`SELECT ${fields},c.reason FROM st_gift_cards c ORDER BY c.issued_at DESC,c.id`),
  db.prepare(`SELECT e.kind,e.event_id AS eventId,e.card_id AS cardId,e.order_id AS orderId,e.amount_cents AS amountCents,e.created_at AS createdAt,
    CASE WHEN e.kind='hold' AND json_extract(o.value_json,'$.payment') IS NOT NULL THEN 'redeemed'
         WHEN e.kind='hold' AND json_extract(o.value_json,'$.checkoutExpiredAt') IS NOT NULL THEN 'released'
         WHEN e.kind='hold' THEN 'held' ELSE e.kind END AS status
    FROM st_gift_card_entries e JOIN st_orders o ON o.id=e.order_id ORDER BY e.created_at DESC,e.rowid DESC`),
 ])
 return {currency:'usd',cards:cards.results,ledger:entries.results}
}

export async function manageGiftCards(request:Request,env:Bindings,readBody:()=>Promise<unknown>) {
 const origin=request.headers.get('origin')
 if((origin&&origin!==env.AUTH_ORIGIN)||(request.method!=='GET'&&origin!==env.AUTH_ORIGIN))fail('ORIGIN','Use this shop’s gift card controls.',403)
 const actor=await current(request,env)
 requirePerson(actor)
 if(!['owner','admin'].includes(actor.role))fail('FORBIDDEN','Only an owner or administrator may manage gift cards.',403)
 if(request.method==='GET') {
  const result=await giftCardRecords(env.DB)
  await live(env,actor)
  return result
 }
 if(request.method==='POST')return issue(env,actor,await readBody())
 return fail('METHOD','Use the supported gift card controls.',405)
}
