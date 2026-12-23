import surface from '../../agent-surface.json'
import { STOP_SCOPES } from './customers/company-stops'
import { fail } from './model'

// What the owner chose for a personal credential is part of its id, so a credential
// issued before the choice existed keeps exactly the tools it had.
export const personalAgentPrefix = 'stall-local:'
const reportsMark = 'reports.', stopsMark = 'stops.'
const always = ['catalog:read'], elected = ['sales:read', 'work:read']

export const newGrantId = (reports: unknown = false, stops: unknown = false) => {
 if (typeof reports !== 'boolean') fail('INPUT', 'reports must be true or false.', 400)
 if (typeof stops !== 'boolean') fail('INPUT', 'stops must be true or false.', 400)
 return (reports ? reportsMark : '') + (stops ? stopsMark : '') + crypto.randomUUID()
}
export const readsReports = (grantId: string) => grantId.startsWith(reportsMark)
export const carriesStops = (grantId: string) => grantId.replace(reportsMark, '').startsWith(stopsMark)
/** Reads, and stops that only ever hold mail back. A personal credential never publishes, sends, refunds or approves through the agent door. */
export const personalScopes = (grantId: string) => [...always, ...(readsReports(grantId) ? elected : []), ...(carriesStops(grantId) ? [STOP_SCOPES.read, STOP_SCOPES.take] : [])]
export const personalTools = (grantId: string) => surface.tools.filter(tool => personalScopes(grantId).includes(tool.scope)).map(tool => tool.name)
