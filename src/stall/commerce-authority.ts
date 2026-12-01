/** Additional authority for a scoped storefront purchase. Native guest checkout
 * keeps its own public-origin contract; an app never inherits that guest door. */
export type CommerceAuthority={allowBankTransfer?:true;channel?:'checkout_link'|'buy_button';check:()=>Promise<void>;statements:(order:Order)=>D1PreparedStatement[]}
import type { Order } from './model'
