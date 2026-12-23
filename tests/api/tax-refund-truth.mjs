// A taxed order whose money goes back in Stripe itself, in Stall, and in both within one minute, and a refund that fails days
// later. Goods, money and the tax Stripe holds agree to the cent after every step. Stripe is stood in for at the network edge.
import assert from 'node:assert/strict'

export async function checkTaxedRefunds({kit,destination}) {
 const {h,tax,stripe}=kit,mug='MUG-BLUE',taxOf=t=>[t.shipping_cost,...t.line_items.data].reduce((n,part)=>n+part.amount_tax,0)
 const sent=async()=>{const {order,session}=await kit.buy(await kit.quote({destination,lines:[{sku:mug,quantity:2}]}));await kit.ship(order.id);return {id:order.id,session}}
 const run=async(id,type,more={},options)=>h.command(type,{orderId:id,revision:(await kit.order(id)).revision,...more},options)
 const refund=async(id,more)=>{const {refunds}=await run(id,'refund.prepare',{reason:'Came back',...more});return run(id,'refund.approve',{refundId:refunds.at(-1).id})}
 const back=({session})=>[...stripe.refunds.values()].filter(r=>r.payment_intent===session.payment_intent&&r.status!=='failed').reduce((n,r)=>n+r.amount,0)
 const fails=async({session})=>{stripe.failRefundLater([...stripe.refunds.values()].findLast(r=>r.payment_intent===session.payment_intent&&r.status==='succeeded').id);await kit.minute(120000)}
 /** What Stripe Tax still holds for the sale, a canceled reversal counted out, and what the tax report says about the same order. */
 const held=async id=>{
  const sale=[...tax.transactions.values()].find(t=>t.reference==='stall-tax-sale-'+id),undo=ref=>[...tax.transactions.values()].filter(t=>t.reversal?.original_transaction===ref)
  const stripeHolds=undo(sale.id).reduce((n,t)=>n+taxOf(t)+undo(t.id).reduce((m,u)=>m+taxOf(u),0),taxOf(sale))
  const rows=(await h.api('/api/stall/tax/liability?from=2000-01-01&to=2100-01-01')).transactions.filter(t=>t.orderId===id)
  return [stripeHolds,rows.reduce((n,t)=>n+t.taxCents,0),rows.reduce((n,t)=>n+t.amountCents,0)]
 }

 // Two mugs are $20 and take $1.65 of tax, postage $5 takes 41 cents: $27.06. One mug with its tax is $10.83.
 // The owner gives it back in Stripe while the same refund waits in Stall. The yes within that minute sends nothing.
 const both=await sent();await run(both.id,'refund.prepare',{kind:'lines',lines:[{sku:mug,quantity:1}],reason:'Came back'})
 stripe.refundInStripe(both.session,1083)
 assert.equal((await run(both.id,'refund.approve',{},{status:409})).error.code,'STRIPE_REFUND');assert.equal(back(both),1083)
 // Whoever records it names the mug, at its price with tax, and exactly the tax of that mug goes back.
 assert.equal((await run(both.id,'refund.record',{reason:'Came back',lines:[{sku:mug,quantity:2}]},{status:400})).error.code,'LINES')
 let order=await run(both.id,'refund.record',{reason:'Came back',lines:[{sku:mug,quantity:1}]})
 assert.deepEqual([order.refunds.map(r=>[r.status,r.lines,r.amountCents,r.taxAllocation.taxCents]),await held(both.id)],[[['succeeded',[{sku:mug,quantity:1}],1083,83]],[123,123,1623]])

 // Days later that refund fails, and Stripe's answer about its tax breaks off. The shop has the money, so it owes the tax again, once.
 tax.fault='cut-reversal';await fails(both);order=await kit.order(both.id)
 assert.deepEqual([order.refunds[0].status,order.refunds[0].taxRestoredId,order.taxOpen.refundId,back(both)],['failed',undefined,order.refunds[0].id,0])
 await h.db.prepare("UPDATE st_tax_transactions SET attempted_at=? WHERE id=?").bind(new Date(Date.now()-60000).toISOString(),`stall-tax-refund-${order.refunds[0].id}-undo`).run()
 await kit.minute(120000);await kit.minute(120000);order=await kit.order(both.id)
 assert.deepEqual([!!order.refunds[0].taxRestoredId,order.taxOpen,await held(both.id)],[true,undefined,[206,206,2706]])
 // So both mugs can go back now, and only the postage and its tax stay.
 order=await refund(both.id,{kind:'lines',lines:[{sku:mug,quantity:2}]})
 assert.deepEqual([order.refunds.at(-1).status,back(both),await held(both.id)],['succeeded',2165,[41,41,541]])

 // A share of the tax and a gift that never arrived leave nothing behind either.
 for(const how of [{taxShare:true},{taxUnchanged:true}]) {
  const late=await sent();await refund(late.id,{kind:'goodwill',amountCents:812,...how});await kit.minute(120000)
  assert.deepEqual([back(late),(await held(late.id))[2]],[812,1894])
  await fails(late);assert.deepEqual([back(late),(await kit.order(late.id)).taxOpen,await held(late.id)],[0,undefined,[206,206,2706]])
 }
}
