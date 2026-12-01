// Persist orders as they would appear after dispatch and refund reconciliation.
export async function storedOrder(h,id,overrides={}) {
 const order={
  id, revision:id+'-revision', status:'shipped', createdAt:'2026-10-20T12:00:00.000Z',
  customerEmail:'parcel-buyer@example.test', currency:'usd', totalCents:2400,
  lines:[{sku:'MUG',name:'Ceramic mug',quantity:1,itemId:'mug',unitCents:2400}],
  requestDigest:id+'-digest', checkoutKey:id+'-checkout',
  payment:{source:'staff',label:'Payment recorded by staff, not confirmed by a payment provider',paidAt:'2026-10-20T12:00:00.000Z'},
  taxTreatment:'no_tax_recorded',
  pierOrigin:'https://warehouse.example.test', pierCustomerId:'shop',
  shipment:{id:id+'-shipment',pierShipmentId:id+'-dispatch',reference:'TRACK-'+id,status:'shipped',preparedBy:'pier'},
  refunds:[], ...overrides,
 };
 await h.db.prepare('INSERT INTO st_orders(id,value_json,revision) VALUES(?,?,?)').bind(id,JSON.stringify(order),order.revision).run();
 return order;
}
