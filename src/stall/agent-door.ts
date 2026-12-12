import surface from '../../agent-surface.json'
import branding from '../branding.json'
import setup from '../../rer-setup.json'
import { authConfig, operatorAuth, runtimeBindings, type Bindings } from '../auth.server'
import { createAgentDoor, operatorAuthPeople, type AgentDoorOptions, type Person, type Trust } from '../modules/agent-door/index.ts'
import { createBusinessSettings, type BusinessManifest } from '../modules/business-settings/index.ts'
import { personalAgent, personalAgentById } from './access'
import { catalogTools } from './agent-catalog'
import { permits } from './permissions'

function ownerClaimTrust(env: Bindings): Trust | null {
 const issuer = env.RER_OWNER_CLAIM_ISSUER
 const installationId = env.RER_OWNER_CLAIM_INSTALLATION_ID
 const publicKeys = env.RER_OWNER_CLAIM_PUBLIC_KEYS
 if (!issuer && !installationId && !publicKeys) return null
 if (!issuer || !installationId || !publicKeys) throw new Error('Incomplete owner claim trust for Stall agents')
 return { issuer, installationId, appOrigin: env.AUTH_ORIGIN, publicKeys: JSON.parse(publicKeys) }
}

const personalAgentPrefix = 'stall-local:'
const personalAgentScopes = [...new Set(surface.tools.map(tool => tool.scope))]

const catalogSponsor = (person: Person | null) =>
 person?.active && permits({ role: person.role, agent: true }, 'catalog') ? person : null

export async function agentResponse(request: Request, original: Bindings) {
 const path = new URL(request.url).pathname
 const settingsPath = ['/api/rer/business-settings', '/rer-business-logo', '/rer-business.css'].includes(path)
 if (!settingsPath && !['/mcp', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp',
  '/api/rer/agent-policy', '/api/rer/agent-access/revoke', '/api/rer/agent-decisions', '/agents'].includes(path) && !path.startsWith('/agents/')) return null

 const env = runtimeBindings(original)
 const settings = () => createBusinessSettings({
  db: env.DB, trust: env.RER_BUSINESS_TRUST, business: setup.business as BusinessManifest,
 })
 if (settingsPath) return settings().handle(request)

 const auth = operatorAuth(env)
 const trust = ownerClaimTrust(env)
 const people = operatorAuthPeople({
  db: env.DB, allowList: authConfig(env).allowList, session: request => auth.getSession(request),
 })
 return createAgentDoor({
  seed: surface.seed, name: trust ? String(await settings().resolve('display_name', branding.name)) : branding.name, specialist: surface.specialist, db: env.DB,
  origin: env.AUTH_ORIGIN, trust, capabilities: surface.capabilities as AgentDoorOptions["capabilities"],
  tools: catalogTools(), notTools: surface.notTools as AgentDoorOptions["notTools"], resources: [],
  people: {
   ...people,
   person: async id => catalogSponsor(await people.person(id)),
   sponsor: async claims => catalogSponsor(await people.sponsor(claims)),
   session: async request => catalogSponsor(await people.session(request)),
   businessRole: person => person.role === 'owner' ? 'owner' : null,
  },
  async localCredentials(request) {
   const bearer = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1]
   if (!bearer) return null
   const grant = await personalAgent(env, bearer)
   return grant ? {
    sponsor: { id: grant.id },
    agent: { id: personalAgentPrefix + grant.grantId, name: 'Stall personal agent', specialist: surface.specialist },
    scopes: personalAgentScopes,
   } : null
  },
  async currentScopes(principal) {
   if (principal.source !== 'local') return principal.scopes
   if (!principal.agent.id.startsWith(personalAgentPrefix)) return []
   const grantId = principal.agent.id.slice(personalAgentPrefix.length)
   if (!grantId) return []
   // Native revocation deletes the grant row. A held approval retains only its stable id.
   const grant = await personalAgentById(env.DB, grantId, principal.person.id)
   return grant ? personalAgentScopes : []
  },
 }).handle(request)
}
