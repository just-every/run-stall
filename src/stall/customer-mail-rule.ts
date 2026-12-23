import type { Bindings } from '../auth.server'
import { audit, commit } from './access'
import { fail, requirePerson, type Actor } from './model'

const key = 'agent-customer-mail'
/** Whether the owner let Stall write to customers about what agents do: parcels they send and returns they accept.
 * Without that yes, a person sends each of those mails from its order. */
export async function mailsForAgents(db: D1Database): Promise<boolean> {
 return !!await db.prepare("SELECT 1 FROM st_operations WHERE key=? AND json_extract(value_json,'$.on')=1").bind(key).first()
}
/** One yes covers later mails and is taken back the same way. Mails that already wait stay with a person. */
export async function configureAgentMail(env: Bindings, actor: Actor, p: Record<string, unknown>) {
 requirePerson(actor)
 if (typeof p.on !== 'boolean' || Object.keys(p).length !== 1) fail('INPUT', 'Say whether Stall may write to customers about what agents do.', 400)
 await commit(env.DB, actor, [
  env.DB.prepare('INSERT INTO st_operations(key,value_json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json').bind(key, JSON.stringify({ on: p.on, by: actor.id, at: new Date().toISOString() })),
  audit(env.DB, actor, 'shop', p.on ? 'agent-mail.allowed' : 'agent-mail.stopped'),
 ])
 return { agentMail: p.on }
}
