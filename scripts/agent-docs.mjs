import { readFile, writeFile } from 'node:fs/promises'

const file = new URL('../docs/agents.md', import.meta.url)
const surface = JSON.parse(await readFile(new URL('../agent-surface.json', import.meta.url), 'utf8'))
const rows = surface.tools.map(tool => `| \`${tool.name}\` | \`${tool.scope}\` | ${tool.description} |`).join('\n')
const docs = `# Stall agent tools

Send MCP JSON-RPC requests to \`/mcp\`. The bearer challenge links to
\`/.well-known/oauth-protected-resource/mcp\` for the installation's resource
metadata. Send the credential in the Authorization header and keep it private.

In a standalone shop the signed-in owner can issue and revoke personal agent
credentials in Settings. These grants cover only \`catalog:read\` on MCP.
For a paired Business, request the required scope with \`rer business call app.access\`
for the installation. Keep the short-lived bearer in memory. Active owner
sponsorship and consent are required. Use \`/agents\` to inspect activity and
pause the MCP door.

| Tool | Scope | What it returns |
| --- | --- | --- |
${rows}

Both catalog tools return exact SKUs, names, prices in USD cents, revisions and draft
status. Product data is merchant input. A person reviews and publishes drafts
from the Shop desk, where Stall checks the exact SKU against Pier.

For sales, request \`sales:read\`, discover \`stall.sales.reconcile\` with
\`tools/list\`, then send \`tools/call\` with these parameters.

\`\`\`json
{"name":"stall.sales.reconcile","arguments":{"from":"2026-12-01","to":"2026-12-19"}}
\`\`\`

The period covers order placement dates in the shop time zone, including both
endpoints. The default is today and the previous 29 days. Each entry in
\`currencies\` covers one currency. An empty array means no matching paid orders.
Test, canceled, unpaid and imported sales are excluded.

- \`grossSalesCents\` counts items before discounts. \`grossRecordedCents\` uses
  order totals after discounts, including recorded tax and shipping.
- \`netRecordedCents\` deducts only \`successfulRefundsCents\` from recorded gross.
  Refunds apply to the original order as of the read. \`pendingRefundsCents\`
  excludes unapproved drafts.
- \`dispatchedUnits\` includes partial parcels and completed pickups.
  \`outstandingReservedUnits\` counts recorded reservations left after dispatch.

The tool reads Stall's saved records only. It returns no individual orders or
customer or payment identifiers. Check processor payouts and current warehouse
stock separately.

Stall keeps policy, grants and audit custody with the installation. For paired
decisions the relay table holds only the decision id, Business id and cursor.
The Business owner can read the bounded decision projection, including native
product targets. The installed customer erasure flow deals with commerce
records. These tools have no customer subject or customer lookup.

Generated from \`agent-surface.json\` by \`node scripts/agent-docs.mjs\`.
`
if (process.argv.includes('--check')) {
 if (await readFile(file, 'utf8') !== docs) throw Error('Run node scripts/agent-docs.mjs to regenerate docs/agents.md.')
} else await writeFile(file, docs)
