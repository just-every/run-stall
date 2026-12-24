import { validateTheme } from './theme-values.mjs'

// One policy for browser transfers and the RER CLI. Credentials, sessions and
// the Pier and Stripe connections saved on Settings never travel; products, orders and import custody do. The destination keeps
// its own claimed owner and authentication records.
const inert=value=>value.startsWith('restored:')?value:'restored:'+value
export const portabilityPolicy = {
 product: 'commerce/stall',
 // A fresh server's automatic heartbeat is an observation, not merchant data.
 // Restore can replace these last observations while all business tables stay empty-only.
 replaceableTables: ['st_operations'],
 // The receiving installation keeps its own Business binding, policy and agent custody.
 // Keep outstanding Business token denials across backup and restore.
 includeTables: ['agent_door_access_revocations'],
 excludeTables: [
  'bs_settings', 'bs_overrides', 'bs_logo', 'bs_team', 'bs_audit', 'bs_assert',
  'agent_door_installer_grants', 'agent_door_state', 'agent_door_agents', 'agent_door_audit', 'agent_door_calls', 'agent_door_approvals',
  'agent_door_reviews', 'agent_door_events', 'agent_door_usage', 'agent_door_relay', 'agent_door_standing_approvals', 'rer_first_run', 'st_bank_transfer_settings','st_bank_transfer_instructions','st_review_state','st_customer_order_history_state','st_customer_registrations','st_customer_registration_limits','st_guest_order_links','st_cart_recovery','st_headless_apps','st_headless_subscriptions','st_headless_limits','st_workflow_authority','st_promotion_authority','st_staff','st_agent_tokens','st_connections','st_guard','st_email_changes','st_email_link_sessions','rer_dependency_keys','rer_dependency_pending','rer_dependency_codes'],
 // Preserve customer/cart and delivery history without transferring authority.
 exportRow(table,row) {
  // The receiving owner says yes to mail about agents' work again.
  if(table==='st_operations'&&row.key==='agent-customer-mail')return {...row,value_json:JSON.stringify({on:false,restored:true})}
  // The source shop tells its owner about Pier and gives back its own holds there.
  if(table==='st_operations'&&row.key==='pier-checkout')return {...row,value_json:JSON.stringify({...JSON.parse(row.value_json),toldAt:'restored'})}
  if(table==='st_operations'&&row.key.startsWith('pier-hold:'))return {...row,value_json:JSON.stringify({...JSON.parse(row.value_json),at:new Date(0).toISOString()})}
  if(table==='st_contact_messages')return {...row,client_key:null}
  if(table==='st_analytics_visitors')return {...row,id_hash:inert(row.id_hash),privacy_hash:inert(row.privacy_hash)}
  if(table==='st_analytics_sessions') {const value=JSON.parse(row.value_json);return {...row,visitor_hash:inert(row.visitor_hash),value_json:JSON.stringify({...value,privacyHash:inert(value.privacyHash),restored:true})}}
  if(table==='st_orders') {
   const value=JSON.parse(row.value_json)
   // A snapshot can predate a source-shop send. Keep the notice history without transferring send authority.
   value.trackingMailRestored=true
   if(value.customerNotices)value.customerNotices=value.customerNotices.map(notice=>notice.status==='submitted'?notice:{...notice,restored:true,...(notice.status==='queued'?{status:'suppressed'}:{})})
   if(value.bankTransfer&&!value.payment)value.bankTransferArchived=true
   if(value.analytics)value.analytics={...value.analytics,visitorHash:undefined,restored:true}
   return {...row,value_json:JSON.stringify(value)}
  }
  if(table==='st_analytics_cost_preferences')return {...row,enabled:0}
  if(table==='st_analytics_history_previews')return {...row,by_actor:inert(row.by_actor)}
  if(table==='st_order_drafts')return {...row,invoice_expires_at:null,invoice_opened_at:null}
  if(table==='st_buy_links')return {...row,restored:1}
  if(table==='st_merch_proposals') { const value=JSON.parse(row.value_json); return {...row,value_json:JSON.stringify({...value,status:'restored',approval:undefined})} }
  if(['st_tax_commerce','st_tax_quotes','st_tax_transactions'].includes(table)) return {...row,restored:1}
  if(table==='st_tax_exemptions') return {...row,restored:1}
  if(table==='st_tax_previews') return {...row,restored:1}
  if(table==='st_shop_carts') return {...row,...(row.guest_hash?{guest_hash:'restored:'+row.id}:{}),checkout_key:'restored:'+row.id,checkout_intent:null,review_digest:null}
  if(table==='st_customer_visitor_preferences') return {...row,id_hash:row.id_hash.startsWith('restored:')?row.id_hash:'restored:'+row.id_hash}
  if(table==='st_headless_customers') return {...row,operator_id:'restored:'+row.id}
  if(table==='st_headless_requests') return {...row,key_hash:'restored:'+row.id,commerce_key:'restored:'+row.id,checkout_hash:null,request_digest:''}
  if(table==='st_promotion_allocations') return {...row,customer_key:'restored:'+row.order_id}
  if(table==='st_uploads') return {...row,client:null}
  return row
 },
 async validateStaged({tables,read}) {
  // Archives created before the theme migration have neither table.
  if(!tables.st_theme_state&&!tables.st_theme_revisions)return true
  if(!tables.st_theme_state||!tables.st_theme_revisions)return false
  const [states,revisions]=await Promise.all([read('st_theme_state'),read('st_theme_revisions')])
  if(!states.length)return !revisions.length
  if(states.length!==1||states[0].id!==1)return false
  const {draft_id:draft,published_id:live}=states[0]
  const unfinished=new Set(),published=new Set()
  for(const {id,value_json,published_at} of revisions) {
   if(typeof id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))return false
   try {
    const value=JSON.parse(value_json)
    const checked=validateTheme(value)
    if(Object.entries(checked).some(([key,field])=>value[key]!==field))return false
   } catch {return false}
   if(published_at===null)unfinished.add(id)
   else if(typeof published_at==='string'&&Number.isFinite(Date.parse(published_at))&&new Date(published_at).toISOString()===published_at)published.add(id)
   else return false
  }
  return (draft===null?unfinished.size===0:unfinished.size===1&&unfinished.has(draft))
   && (live===null||published.has(live))
 },
 requiredConfiguration: ['OWNER_EMAIL','SESSION_SECRET','SETUP_TOKEN','AUTH_ORIGIN','MAIL_PROVIDER','MAIL_FROM','PIER_ORIGIN','PIER_SESSION','PIER_CUSTOMER_ID','STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET'],
};

export default portabilityPolicy;
