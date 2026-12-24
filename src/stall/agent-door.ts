import surface from '../../agent-surface.json'
import branding from '../branding.json'
import setup from '../../rer-setup.json'
import { authConfig, operatorAuth, runtimeBindings, type Bindings } from '../auth.server'
import { createAgentDoor, isAgentDoorPath, operatorAuthPeople, type AgentDoorOptions, type Person, type Trust } from '../modules/agent-door/index.ts'
import { createBusinessSettings, type BusinessManifest } from '../modules/business-settings/index.ts'
import { personalAgent, personalAgentById } from './access'
import { catalogTools } from './agent-catalog'
import { codeSalesTool } from './agent-code-sales'
import { customerTools } from './agent-customer'
import { elsewhereIncomeTool, elsewhereTool } from './agent-elsewhere'
import { storefrontTools } from './agent-storefront'
import { operationTools } from './agent-operations'
import { payoutTools } from './agent-payouts'
import { publicationTools } from './agent-publication'
import { refundTools } from './agent-refunds'
import { salesTool } from './agent-sales'
import { salesExportTool } from './agent-sales-export'
import { stopTools } from './agent-stops'
import { withShopMoney } from './agent-summary'
import { taxPrepareTool, taxSupportTools } from './agent-tax'
import { workTool } from './agent-work'
import { relayStops, STOP_ROUND } from './customers/company-stops'
import { personalAgentPrefix, personalScopes } from './personal-grants'
import { permits } from './permissions'

function ownerClaimTrust(env: Bindings): Trust | null {
 const issuer = env.RER_OWNER_CLAIM_ISSUER
 const installationId = env.RER_OWNER_CLAIM_INSTALLATION_ID
 const publicKeys = env.RER_OWNER_CLAIM_PUBLIC_KEYS
 if (!issuer && !installationId && !publicKeys) return null
 if (!issuer || !installationId || !publicKeys) throw new Error('Incomplete owner claim trust for Stall agents')
 return { issuer, installationId, appOrigin: env.AUTH_ORIGIN, publicKeys: JSON.parse(publicKeys) }
}

const agentSponsor = (person: Person | null) =>
 person?.active && permits({ role: person.role, agent: true }, 'catalog') ? person : null

export async function agentResponse(request: Request, original: Bindings) {
 const path = new URL(request.url).pathname
 const settingsPath = ['/api/rer/business-settings', '/rer-business-logo', '/rer-business.css'].includes(path)
 if (!settingsPath && !isAgentDoorPath(path)) return null

 const env = runtimeBindings(original)
 const auth = operatorAuth(env)
 // Trust from a hosted Business carries no email. The team adapter names the claimed owner whose settings this shop takes.
 const settings = () => createBusinessSettings({
  db: env.DB, trust: env.RER_BUSINESS_TRUST, business: setup.business as BusinessManifest, team: auth.businessTeam,
 })
 if (settingsPath) return settings().handle(request)

 const trust = ownerClaimTrust(env)
 const people = operatorAuthPeople({
  db: env.DB, allowList: authConfig(env).allowList, session: request => auth.getSession(request),
 })
 const door = { request, trust }
 const support = [...refundTools(env, door), elsewhereIncomeTool(env, door), salesExportTool(env), codeSalesTool(env), ...payoutTools(env), ...taxSupportTools(env)]
 const delegated = [...publicationTools(env, door), ...operationTools(env, door), ...customerTools(env, door), ...storefrontTools(env, door), ...stopTools(env, door), taxPrepareTool(env, door), elsewhereTool(env, door), workTool(env)]
 const tools = [...catalogTools(), salesTool, ...support, ...delegated].map(withShopMoney)
 return createAgentDoor({
  seed: surface.seed, name: trust ? String(await settings().resolve('display_name', branding.name)) : branding.name, specialist: surface.specialist, db: env.DB,
  instructions: STOP_ROUND('stall', !!relayStops(env)),
  origin: env.AUTH_ORIGIN, trust, capabilities: surface.capabilities as AgentDoorOptions["capabilities"],
  tools, notTools: surface.notTools as AgentDoorOptions["notTools"], resources: [],
  people: {
   ...people,
   person: async id => agentSponsor(await people.person(id)),
   sponsor: async claims => agentSponsor(await people.sponsor(claims)),
   session: async request => agentSponsor(await people.session(request)),
   businessRole: person => person.role === 'owner' ? 'owner' : null,
  },
  async localCredentials(request) {
   const bearer = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1]
   if (!bearer) return null
   const grant = await personalAgent(env, bearer)
   return grant ? {
    sponsor: { id: grant.id },
    agent: { id: personalAgentPrefix + grant.grantId, name: 'Stall personal agent', specialist: surface.specialist },
    // Only what the owner chose for this credential. New Business tools must not widen it.
    scopes: personalScopes(grant.grantId),
   } : null
  },
  async currentScopes(principal) {
   if (principal.source !== 'local') {
    const finance = permits({ role: principal.person.role, agent: true }, 'finance')
    const owner = principal.source === 'business' && !!principal.consent && principal.person.role === 'owner'
    const paired = owner && await env.DB.prepare(`SELECT 1
     FROM bs_settings b JOIN agent_door_state d ON d.id=1 WHERE b.singleton=1 AND b.stopped=0
     AND json_extract(b.document,'$.business')=json_extract(d.envelope,'$.business')`).first()
    return principal.scopes.filter(scope => {
     if (scope === 'catalog:refresh' && !principal.scopes.includes('catalog:publish')) return false
     if (delegated.some(tool => tool.scope === scope)) return !!paired
     if (support.some(tool => tool.scope === scope)) return !!paired && finance
     return scope !== salesTool.scope || finance
    })
   }
   if (!principal.agent.id.startsWith(personalAgentPrefix)) return []
   const grantId = principal.agent.id.slice(personalAgentPrefix.length)
   if (!grantId) return []
   // Native revocation deletes the grant row. A held approval retains only its stable id.
   const grant = await personalAgentById(env.DB, grantId, principal.person.id)
   return grant ? personalScopes(grantId) : []
  },
 }).handle(request)
}
