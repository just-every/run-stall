// Stripe Tax transactions and reversals: a reference is used once across both, a reversal never takes back more than is left,
// and a flat amount is spread over what is left on each line and on shipping.
const refuse=message=>({status:400,body:{error:{type:'invalid_request_error',message}}})
const total=part=>part.amount+part.amount_tax
/** Largest remainders, so the parts add up to the amount. */
function spread(amount,weights) {
 const sum=weights.reduce((n,w)=>n+w,0),parts=weights.map((weight,i)=>({i,cents:Math.floor(amount*weight/sum),rest:amount*weight%sum}))
 let left=amount-parts.reduce((n,p)=>n+p.cents,0)
 for(const part of [...parts].sort((a,b)=>b.rest-a.rest||a.i-b.i)){if(!left)break;part.cents++;left--}
 return parts.map(p=>p.cents)
}
export function transactionEdge({calculations,transactions,edge,live}) {
 const now=()=>Math.floor(Date.now()/1000)
 /** What is still recorded on each line and on shipping, after the earlier reversals. */
 function left(sale) {
  // A partial reversal that was itself reversed in full counts for nothing.
  const reversals=[...transactions.values()].filter(t=>t.reversal?.original_transaction===sale.id&&![...transactions.values()].some(u=>u.reversal?.original_transaction===t.id))
  const open=(part,taken)=>taken.reduce((o,t)=>({amount:o.amount+t.amount,amount_tax:o.amount_tax+t.amount_tax}),{amount:part.amount,amount_tax:part.amount_tax})
  return {lines:sale.line_items.data.map(line=>({line,...open(line,reversals.flatMap(r=>r.line_items.data.filter(l=>l.reversal.original_line_item===line.id)))})),shipping:open(sale.shipping_cost,reversals.map(r=>r.shipping_cost))}
 }
 return function record(form,sale) {
  const reference=form.get('reference'),number=transactions.size+1,id='tax_'+number
  if([...transactions.values()].some(t=>t.reference===reference))return refuse(`A tax transaction with the reference ${reference} already exists.`)
  const original=sale?calculations.get(form.get('calculation')):transactions.get(form.get('original_transaction'))
  if(!original)return refuse('No such record: tax writes must name original provider evidence.')
  const base={id,object:'tax.transaction',livemode:live,currency:'usd',reference}
  if(sale) {
   const {calculation,items}=original,{tax_breakdown,...shipping}=calculation.shipping_cost
   if(calculation.expires_at<=now())return refuse('This tax calculation has expired.')
   const posted=form.has('posted_at')?Number(form.get('posted_at')):edge.transactionTime??now()
   if(form.has('posted_at')&&(posted<calculation.tax_date-1||posted>now()))return refuse('posted_at must fall between the tax date and now.')
   return {status:200,body:{...base,type:'transaction',calculation:calculation.id,tax_date:calculation.tax_date,posted_at:posted,created:edge.transactionTime??now(),customer_details:calculation.customer_details,ship_from_details:calculation.ship_from_details,shipping_cost:shipping,line_items:{object:'list',has_more:false,data:items.map(({tax_breakdown,...item},i)=>({...item,id:`tax_li_${number}x${i}`}))}}}
  }
  const open=left(original),data=[],shipping_cost={amount:0,amount_tax:0}
  const take=(line,amount,amount_tax,rest)=>data.push({...line,id:`tax_li_${number}x${data.length}`,amount,amount_tax,reversal:{original_line_item:line.id},...rest})
  if(form.get('mode')==='full') {
   if(original.type!=='reversal'||[...transactions.values()].some(t=>t.reversal?.original_transaction===original.id))return refuse('This transaction is already fully reversed.')
   for(const line of original.line_items.data)take(line,-line.amount,-line.amount_tax||0)
   Object.assign(shipping_cost,{amount:-original.shipping_cost.amount||0,amount_tax:-original.shipping_cost.amount_tax||0})
  } else if(form.has('flat_amount')) {
   const flat=-Number(form.get('flat_amount')),parts=[...open.lines,open.shipping]
   if(!(flat>0)||flat>parts.reduce((n,p)=>n+total(p),0))return refuse('The reversal is larger than what is left on the transaction.')
   spread(flat,parts.map(total)).forEach((cents,i)=>{
    const part=parts[i],amount_tax=total(part)?Math.round(cents*part.amount_tax/total(part)):0
    if(part.line){if(cents)take(part.line,amount_tax-cents,-amount_tax||0)}else Object.assign(shipping_cost,{amount:amount_tax-cents||0,amount_tax:-amount_tax||0})
   })
  } else {
   for(let i=0;form.has(`line_items[${i}][amount]`);i++) {
    const field=key=>form.get(`line_items[${i}][${key}]`),part=open.lines.find(p=>p.line.id===field('original_line_item')),amount=Number(field('amount')),amount_tax=Number(field('amount_tax'))
    if(!part||amount>0||amount_tax>0||part.amount+amount<0||part.amount_tax+amount_tax<0)return refuse('The reversal is larger than what is left on the line.')
    take(part.line,amount,amount_tax,{quantity:Number(field('quantity')??1),reference:field('reference')})
   }
   shipping_cost.amount=Number(form.get('shipping_cost[amount]')??0);shipping_cost.amount_tax=Number(form.get('shipping_cost[amount_tax]')??0)
   if(open.shipping.amount+shipping_cost.amount<0||open.shipping.amount_tax+shipping_cost.amount_tax<0)return refuse('The reversal is larger than the shipping left.')
  }
  const at=edge.transactionTime??now()
  return {status:200,body:{...base,type:'reversal',tax_date:original.tax_date,posted_at:at,created:at,customer_details:original.customer_details,ship_from_details:original.ship_from_details,shipping_cost,reversal:{original_transaction:original.id},line_items:{object:'list',has_more:false,data}}}
 }
}
