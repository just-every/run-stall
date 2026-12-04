import { agentResponse } from '../../src/stall/agent-door'
import { stallResponse, stallScheduled } from '../../src/stall/api'
import { toolsResponse } from '../../src/stall/tools'
import { authResponse } from '../../src/auth.server'
import { shopRedirect } from '../../src/stall/shop-pages'
export default {async fetch(request:Request,env:any){return await agentResponse(request,env) ?? await toolsResponse(request,env) ?? await stallResponse(request,env) ?? await authResponse(request,env) ?? await shopRedirect(request,env) ?? new Response('Not found',{status:404})},async scheduled(event:ScheduledController,env:any){await stallScheduled(env,event?.scheduledTime)}}
