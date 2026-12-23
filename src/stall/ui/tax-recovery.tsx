import { useState } from 'react'
import { errorMessage,request } from './api'
import { Notice } from './primitives'

/** The owner names the transaction Stripe already holds. Stall only reads it. On an order's own page the order and refund are known. */
export function TaxTransactionRecovery({order,onRecovered}:{order?:{orderId:string;refundId?:string};onRecovered?:()=>void}) {
 const [orderId,setOrderId]=useState(''),[refundId,setRefundId]=useState(''),[transactionId,setTransactionId]=useState(''),[error,setError]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 const target=order??{orderId:orderId.trim(),...(refundId.trim()?{refundId:refundId.trim()}:{})}
 async function recover() {
  setBusy(true);setError('');setStatus('')
  try {await request('/api/stall/tax/recover',{...target,transactionId:transactionId.trim()});setStatus('Stripe’s tax transaction matches and is saved on the order.');onRecovered?.()}
  catch(error){setError(errorMessage(error))}finally{setBusy(false)}
 }
 return <form className="st-stack" onSubmit={event=>{event.preventDefault();void recover()}}>
  <p>In Stripe, open Tax, then Transactions, and copy the ID of the transaction. Stall reads it and checks its reference and exact amounts. It records nothing new at Stripe.</p>
  {!order&&<><label>Order ID<input required value={orderId} onChange={event=>setOrderId(event.target.value)} /></label>
  <label>Refund ID · only for the tax of a refund<input value={refundId} onChange={event=>setRefundId(event.target.value)} /></label></>}
  <label>Stripe tax transaction ID<input required placeholder="tax_…" value={transactionId} onChange={event=>setTransactionId(event.target.value)} /></label>
  <div className="st-actions"><button className="st-secondary" disabled={busy||!target.orderId||!transactionId.trim()}>{busy?'Checking with Stripe…':'Save transaction ID'}</button></div>
  {error&&<Notice error>{error}</Notice>}{status&&<p role="status">{status}</p>}
 </form>
}
