import { ToolRefusal, type ToolContext, type Trust } from '../modules/agent-door/index.ts'
import { verifyJws } from '../modules/agent-door/credentials.ts'
import { Problem, type Actor } from './model'

export type BusinessDoor = { request: Request; trust: Trust | null }

// Direct calls can lose their individual bearer during a Pier read. Held
// calls execute in the approver's session under the saved Business consent.
async function accessFence({ request, trust }: BusinessDoor, ctx: ToolContext) {
 if (ctx.approvers.length) return []
 const bearer = request.headers.get('authorization')?.match(/^Bearer[ \t]+([^\s]+)$/i)?.[1]
 const claims = trust && bearer && await verifyJws(bearer, 'at+jwt', trust.publicKeys)
 if (!claims || typeof claims.jti !== 'string' || typeof claims.exp !== 'number' || claims.consent !== ctx.consent)
  throw new ToolRefusal('insufficient_scope', 'Use a current Business grant.')
 return [ctx.db.prepare(`INSERT INTO st_guard(value) SELECT ?>unixepoch() AND NOT EXISTS(
  SELECT 1 FROM agent_door_access_revocations WHERE issuer=? AND origin=? AND business=?
  AND installation_id=? AND token_id=? AND token_exp=?)`)
  .bind(claims.exp, trust.issuer, trust.appOrigin, claims.business, trust.installationId, claims.jti, claims.exp)]
}

export async function businessActor(door: BusinessDoor, ctx: ToolContext, tool: {name:string; scope:string; classes:string[]}): Promise<Actor> {
 const { db, person, agent, consent } = ctx
 if (!consent || ctx.door !== 'mcp' || !ctx.scopes.includes(tool.scope))
  throw new ToolRefusal('insufficient_scope', 'Use the explicitly consented Business scope.')
 const decision = await db.prepare(`SELECT json_extract(row,'$.revision') AS revision, json_extract(envelope,'$.seq') AS seq,
  json_extract(row,'$.decision') AS disposition
  FROM agent_door_audit a JOIN agent_door_state d ON d.id=1 JOIN bs_settings b ON b.singleton=1
  WHERE a.id=? AND a.agent=? AND json_extract(row,'$.tool')=? AND json_extract(row,'$.consent')=?
  AND json_extract(row,'$.sponsor.id')=? AND json_extract(b.document,'$.business')=json_extract(d.envelope,'$.business')`)
  .bind(ctx.operationId, agent.id, tool.name, consent, person.id).first<{ revision: number; seq: number; disposition: string }>()
 // Only these two external tools can run before review. Their native
 // handlers still check the exact reservation or routine return eligibility.
 const reviewable = !tool.classes.includes('external') ||
  tool.name === 'stall.return.accept' || tool.name === 'stall.shipment.dispatch'
 if (!decision?.revision || !(decision.disposition === 'autonomous' || (decision.disposition === 'review' && reviewable)
  || (decision.disposition === 'approval' && ctx.approvers.length)))
  throw new ToolRefusal('person_required', 'Have a person review and complete this action in Stall.')
 const sponsor = await db.prepare("SELECT version FROM oa_operators WHERE id=? AND role='owner' AND status='active'")
  .bind(person.id).first<{ version: number }>()
 if (!sponsor) throw new ToolRefusal('sponsor_unavailable', 'The sponsoring owner is no longer available.')
 // A person can say yes after the policy changed. The door decides again then and records that run, so an
 // approved call is held to the policy of the yes, and every other call to the one it was admitted under.
 const yes = ctx.approvers.length ? await db.prepare(`SELECT json_extract(row,'$.revision') AS revision FROM agent_door_audit
  WHERE agent=? AND json_extract(row,'$.decision_id')=? AND json_extract(row,'$.approval.id') IS NOT NULL
  AND json_extract(row,'$.outcome')='running' ORDER BY sequence DESC LIMIT 1`)
  .bind(agent.id, ctx.operationId).first<{ revision: number }>() : null
 const guards = await accessFence(door, ctx)
 guards.push(db.prepare(`INSERT INTO st_guard(value) VALUES(EXISTS(
  SELECT 1 FROM agent_door_state JOIN bs_settings ON singleton=1 WHERE agent_door_state.id=1
  AND json_extract(document,'$.business')=json_extract(envelope,'$.business')
  AND json_extract(envelope,'$.revision')=? AND json_extract(envelope,'$.seq')=?))`).bind(yes?.revision ?? decision.revision, decision.seq))
 return { id: person.id, role: person.role, email: person.email, version: sponsor.version,
  agent: true, grantId: agent.id, businessConsent: consent, businessTool: tool.name, businessGuards: guards }
}

export function commerceRefusal(error: unknown, details?: { next: string; uncertain?: true }): never {
 if (error instanceof Problem) throw new ToolRefusal(error.code.toLowerCase(), error.message, details)
 if (error instanceof Error && /CHECK constraint failed|UNIQUE constraint failed/.test(error.message))
  throw new ToolRefusal('changed', 'Record or authority changed. Inspect the current state again.', details)
 throw error
}
