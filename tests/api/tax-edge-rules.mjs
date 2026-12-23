// What the simulated Stripe Tax knows about four states. Rates and exemptions are synthetic; the shape of the answers is Stripe's.
// CA and TX tax goods and shipping. PA exempts clothing. MA does not tax shipping. Everywhere else there is one state rate.
export const clothing='txcd_20030000',nontaxable='txcd_00000000'
const states={
 CA:{rates:[['state','California',6],['county','Los Angeles County',0.25],['city','Los Angeles',1],['district','County transportation district',1]]},
 TX:{rates:[['state','Texas',6.25],['county','Travis County',0.5],['city','Austin',1],['district','Capital transit district',0.5]]},
 PA:{rates:[['state','Pennsylvania',6]],exempt:[clothing]},
 MA:{rates:[['state','Massachusetts',6.25]],exempt:['shipping']},
}
// A preview asks for no lines, so it gets one synthetic combined rate.
const combinedRates={CA:8.25,TX:6.25}
/** One line's or the shipping's breakdown, as Stripe answers it for this destination. */
export function breakdown({destination,collecting,exempt,combined},amount,code) {
 const {state}=destination,known=states[state]??{rates:[['state',state,5]]}
 const rule=combined&&combinedRates[state]?{...known,rates:[['city',state,combinedRates[state]]]}:known
 const jurisdiction=(level,display_name)=>({level,display_name,country:'US',state})
 const untaxed=(taxability_reason,tax_rate_details)=>({amount:0,inclusive:false,taxable_amount:0,taxability_reason,jurisdiction:jurisdiction('state',rule.rates[0][1]),tax_rate_details})
 // Without a registration there Stripe calculates no tax and says so. Where a state imposes none it names no rate.
 if(!collecting)return [untaxed('not_collecting',{country:'US',state,percentage_decimal:'0.0',tax_type:'sales_tax'})]
 if(!exempt&&rule.exempt?.includes(code))return [untaxed('product_exempt',null)]
 return rule.rates.map(([level,name,percent])=>{
  // Test-only address-dependent rates distinguish the same ZIP's streets.
  const rate=level==='city'&&destination.line1==='2 synthetic-stall-street'?percent+(combined?1.25:1):percent,free=exempt||code===nontaxable
  return {amount:free?0:Math.round(amount*rate/100),inclusive:false,taxable_amount:free?0:amount,taxability_reason:exempt?'customer_exempt':code===nontaxable?'not_collecting':'standard_rated',jurisdiction:jurisdiction(level,name),tax_rate_details:{country:'US',state,percentage_decimal:String(rate),tax_type:'sales_tax'}}
 })
}
export const taxOf=entries=>entries.reduce((sum,entry)=>sum+entry.amount,0)
/** The calculation's own summary adds the lines up by rate and reason. It names no jurisdiction. */
export function summary(entries) {
 const rows=new Map()
 for(const {jurisdiction,...entry} of entries) {
  const key=JSON.stringify([jurisdiction.level,entry.taxability_reason,entry.tax_rate_details]),row=rows.get(key)
  if(row){row.amount+=entry.amount;row.taxable_amount+=entry.taxable_amount}else rows.set(key,{...entry})
 }
 return [...rows.values()]
}
