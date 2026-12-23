import type { ToolDefinition } from '../modules/agent-door/index.ts'
import { withMoneyDisplay } from '../modules/agent-door/page-words.ts'
import { currencyCode } from './market'

/** The amounts in these summaries have always been in whole dollars, in the currencies a shop or an order can have. */
const major = { USD: 'major', AUD: 'major', NZD: 'major' } as const
export const withShopMoney = (tool: ToolDefinition) => withMoneyDisplay(tool, { summary: major })

/** A sum with its currency, written the way the approval page writes the amount: "USD 24.50". */
export const sum = (cents: number, currency = currencyCode) => new Intl.NumberFormat('en',
 { style: 'currency', currency, currencyDisplay: 'code' }).format(cents / 100).replace(/\s/g, ' ')
/** Record ids in brackets stay in the saved summary; the pages leave them out. */
export const exactly = (label: string, ...revisions: unknown[]) => label + revisions.map(revision => ` (${revision})`).join('')
/** An agent can ask with a revision that is no longer current. The tool refuses that call when it runs. */
export const outdated = (record: string, ...revisions: unknown[]) => exactly(`This ${record} changed after the agent read it, so a yes will do nothing.`, ...revisions)
