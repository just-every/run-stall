import { cityLine,shopCurrency } from '../market'
import { CustomerBalances } from './customer-balances'
import { CustomerRegistrationForm } from './customer-registration'
import { OrderLinkRequest } from './order-link-request'
import { useEffect,useState } from 'react'
import { request,errorMessage,money } from './api'
import { Notice,Section } from './primitives'
import { AddressBook } from './address-book'
import { ReorderCart } from './reorder-cart'
import type { AccountData,Cart,OwnOrder,ReturnCase } from './customer-types'
import { OrderDownloads } from './order-downloads'
import { ReturnHelp } from './return-help'
import { PurchaseReview } from './purchase-review'
import { ShopperPickup } from './pickup'
import { ShopperSubstitution } from './substitution'
const status=(value:string)=>value.replaceAll('_',' ')
/** What the buyer reads for an order that waits here. Other states read as they are named. */
const orderStates:Record<string,string>={reserved:'paid, being prepared',shortfall:'paid, waiting for stock'}
const orderState=(value:string)=>orderStates[value]??status(value)
function ReceiptDownload({ orderId, token }: { orderId: string; token: string }) {
 const [busy, setBusy] = useState(false), [error, setError] = useState('')
 async function download() {
  setBusy(true)
  setError('')
  try {
   const path = token ? '/api/stall/guest-order/receipt.pdf' : '/api/stall/account/orders/' + encodeURIComponent(orderId) + '/receipt.pdf'
   const response = await fetch(path, { cache: 'no-store', headers: token ? { 'X-Stall-Order-Token': token } : {} })
   if (!response.ok) throw new Error('Receipt unavailable. Refresh your order or open a current guest link.')
   const url = URL.createObjectURL(await response.blob()), anchor = document.createElement('a')
   anchor.href = url
   anchor.download = `receipt-${orderId}.pdf`
   anchor.click()
   setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (error) { setError(errorMessage(error)) }
  finally { setBusy(false) }
 }
 return <><button className="st-secondary" disabled={busy} onClick={() => void download()}>{busy ? 'Downloading receipt…' : 'Download receipt (PDF)'}</button>{error && <Notice error>{error}</Notice>}</>
}

export function CustomerAccount() {
 const [account,setAccount]=useState<AccountData>(),[guest,setGuest]=useState<{order:OwnOrder;expiresAt:string;returnCases:ReturnCase[]}>(),[token,setToken]=useState(''),[cart,setCart]=useState<Cart>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[link,setLink]=useState('')
 useEffect(()=>{
  let generation=0
  const load=()=>{
   const current=++generation
   setAccount(undefined);setGuest(undefined);setCart(undefined);setToken('');setError('');setLoading(true)
   const saved=new URLSearchParams(location.search).get('cartId'),capability=new URLSearchParams(location.hash.slice(1)).get('orderLink')
   let pending:Promise<void>
   if(saved)pending=request<{cart:Cart}>('/api/stall/cart?cartId='+encodeURIComponent(saved)).then(data=>{if(current===generation)setCart(data.cart)})
   else if(capability){
    setToken(capability);history.replaceState(null,'',location.pathname+location.search)
    pending=fetch('/api/stall/guest-order',{headers:{'X-Stall-Order-Token':capability},cache:'no-store'}).then(async response=>{
     const data=await response.json() as {order:OwnOrder;expiresAt:string;returnCases:ReturnCase[];error?:{message?:string}}
     if(!response.ok)throw Error(data.error?.message??'This order link is unavailable or expired.')
     if(current===generation)setGuest(data)
    })
   }else pending=request<AccountData>('/api/stall/account').then(data=>{if(current===generation)setAccount(data)})
   void pending.catch(error=>{if(current===generation)setError(errorMessage(error))}).finally(()=>{if(current===generation)setLoading(false)})
  }
  load();addEventListener('hashchange',load)
  return()=>{generation++;removeEventListener('hashchange',load)}
 },[])
 async function reorder(orderId:string){setBusy(true);setError('');setLink('');try{const result=await request<{cart:Cart}>('/api/stall/cart/reorder',{orderId,...(token?{guestToken:token}:{})});setCart(result.cart);history.replaceState(null,'','/order?cartId='+encodeURIComponent(result.cart.id))}catch(error){setError(errorMessage(error))}finally{setBusy(false)}}
 async function guestLink(orderId:string){setBusy(true);setError('');try{const result=await request<{token:string;expiresAt:string}>('/api/stall/account/guest-order-link',{orderId});setLink(`${location.origin}/order#orderLink=${encodeURIComponent(result.token)}`)}catch(error){setError(errorMessage(error))}finally{setBusy(false)}}
 async function revoke(orderId:string){setBusy(true);setError('');try{await request('/api/stall/account/guest-order-link',{orderId},'DELETE');setLink('')}catch(error){setError(errorMessage(error))}finally{setBusy(false)}}
 const orders=guest?[guest.order]:account?.orders??[],cases=guest?.returnCases??account?.returnCases??[]
 const updateOrder=(order:OwnOrder)=>setAccount(current=>current&&{...current,orders:current.orders.map(item=>item.id===order.id?order:item)})
 const refresh=()=>{if(token)void fetch('/api/stall/guest-order',{headers:{'X-Stall-Order-Token':token},cache:'no-store'}).then(r=>r.json() as Promise<{order:OwnOrder;expiresAt:string;returnCases:ReturnCase[]}>).then(setGuest);else void request<AccountData>('/api/stall/account').then(setAccount)}
 if(cart)return <ReorderCart key={cart.id} initial={cart} close={()=>{setCart(undefined);history.replaceState(null,'','/order'+(token?'#orderLink='+encodeURIComponent(token):''));location.reload()}}/>
 return <><Section title={guest?'Your guest order':'Your account'}>{loading&&<p role="status">Loading your orders…</p>}{error&&<Notice error>{error}{!token&&<> <a href="/signin?returnTo=%2Forder">Sign in or recover access</a></>}</Notice>}{account&&<p>{account.email} · <a href="/auth/settings/identity">Sign-in settings</a></p>}{guest&&<p>This private link opens only this order. It expires {new Date(guest.expiresAt).toLocaleString()}.</p>}{!loading&&!account&&!guest&&!token&&<p>Sign in with the verified email on your orders. Without an account, ask for a link to your order below.</p>}{(account||guest)&&<><h3>Order history</h3>{!orders.length&&<p>No orders are recorded for this verified email.</p>}{orders.map(order=><article key={order.id} className="st-stack st-account-order" aria-label={`Order ${order.id}`}><div className="st-row"><div><h3>{order.imported?'Imported order '+order.source?.recordId:'Order '+(order.source?.recordId??order.id.slice(0,8))}</h3><p><time dateTime={order.createdAt}>{new Date(order.createdAt).toLocaleString()}</time> · {orderState(order.status)}</p></div><strong>{money(order.totalCents,order.currency)}</strong></div><ul className="st-lines">{order.lines.map(line=><li key={line.sku}><span>{line.name} × {line.quantity}</span><strong>{money(line.unitCents*line.quantity,order.currency)}</strong></li>)}</ul>{['paid','reserved','shipped','shortfall','picked_up'].includes(order.status)&&order.lines.some(line=>line.digital)&&<OrderDownloads orderId={order.id} token={token}/>}{order.substitution&&<ShopperSubstitution key={order.substitution.id} orderId={order.id} currency={order.currency}offer={order.substitution} guest={!!guest} updated={updateOrder}/>}{order.pickup&&<ShopperPickup pickup={order.pickup}/>}{account&&order.reviewLines?.map(line=><PurchaseReview key={line.sku} line={line} orderId={order.id}/>)}<div className="st-actions">{order.receiptAvailable&&<ReceiptDownload orderId={order.id} token={token}/>}<button disabled={busy} onClick={()=>void reorder(order.id)}>{busy?'Preparing…':'Reorder'}<span className="st-sr-only"> order {order.id.slice(0,8)}</span></button>{account&&!order.imported&&<button className="st-secondary" disabled={busy} onClick={()=>void guestLink(order.id)}>Create guest order link<span className="st-sr-only"> for {order.id.slice(0,8)}</span></button>}{account&&!order.imported&&<button className="st-secondary" disabled={busy} onClick={()=>void revoke(order.id)}>Revoke guest links<span className="st-sr-only"> for {order.id.slice(0,8)}</span></button>}</div><details><summary>Delivery, refunds and requests</summary>{order.shippingDetails&&<address>{order.shippingDetails.name}<br/>{order.shippingDetails.address.line1}<br/>{cityLine(order.shippingDetails.address)}</address>}{order.shipment?<><p>Shipment: {status(order.shipment.status)}</p>{order.shipment.dispatches?.map((dispatch,i)=><p key={i}>{dispatch.deliveryStatus&&status(dispatch.deliveryStatus)} {dispatch.tracking?.map((tracking,j)=><span key={j}> {tracking.trackingCode&&<>Tracking: {tracking.trackingCode}</>}{tracking.trackingUrl&&/^https:\/\//.test(tracking.trackingUrl)&&<> · <a href={tracking.trackingUrl} rel="noreferrer" target="_blank">Track shipment</a></>}</span>)}</p>)}</>:!order.pickup&&order.lines.some(line=>!line.digital)&&<p>No shipment recorded.</p>}{order.refunds.length?<ul>{order.refunds.map(refund=><li key={refund.id}>{money(refund.amountCents,order.currency)} · {status(refund.status)}</li>)}</ul>:<p>No refunds recorded.</p>}{account?.requests.filter(item=>item.orderId===order.id&&!cases.some(c=>c.id===item.id)).map(item=><p key={item.id}>{status(item.kind)} request received {new Date(item.createdAt).toLocaleString()} · {item.goodsReceivedAt?'Goods received '+new Date(item.goodsReceivedAt).toLocaleString():'Awaiting staff review'}</p>)}</details>{!order.imported&&['paid','reserved','shipped','picked_up'].includes(order.status)&&<details open={cases.some(c=>c.orderId===order.id)}><summary>Returns, exchanges and cancellation</summary><ReturnHelp order={order} token={token} cases={cases.filter(c=>c.orderId===order.id)} refresh={refresh}/></details>}</article>)}</>}{link&&<Notice><label>Private guest order link<input readOnly value={link} onFocus={event=>event.target.select()}/></label><p>Anyone with this link can view and reorder this order and use its available downloads until the link expires.</p><a href={link}>Open guest order link</a></Notice>}</Section>{!loading&&!account&&!guest&&<OrderLinkRequest/>}{!loading&&!account&&!guest&&!token&&<CustomerRegistrationForm/>}{account&&<><AddressBook account={account} updated={setAccount}/>{shopCurrency==='usd'&&<CustomerBalances/>}</>}</>
}
