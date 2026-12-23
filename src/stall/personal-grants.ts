import surface from '../../agent-surface.json'
import { fail } from './model'

// What the owner chose for a personal credential is part of its id, so a credential
// issued before the choice existed keeps exactly the tools it had.
export const personalAgentPrefix = 'stall-local:'
const reportsMark = 'reports.'
const always = ['catalog:read'], elected = ['sales:read', 'work:read']

export const newGrantId = (reports: unknown = false) => {
 if (typeof reports !== 'boolean') fail('INPUT', 'reports must be true or false.', 400)
 return (reports ? reportsMark : '') + crypto.randomUUID()
}
export const readsReports = (grantId: string) => grantId.startsWith(reportsMark)
/** Reads only. A personal credential never publishes, sends, refunds or approves through the agent door. */
export const personalScopes = (grantId: string) => readsReports(grantId) ? [...always, ...elected] : always
export const personalTools = (grantId: string) => surface.tools.filter(tool => personalScopes(grantId).includes(tool.scope)).map(tool => tool.name)
