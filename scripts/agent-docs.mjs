import { readFile, writeFile } from 'node:fs/promises'

const file = new URL('../docs/agents.md', import.meta.url)
const surface = JSON.parse(await readFile(new URL('../agent-surface.json', import.meta.url), 'utf8'))
const rows = surface.tools.map(tool => `| \`${tool.name}\` | \`${tool.scope}\` | ${tool.description} |`).join('\n')
const docs = `# Stall agent tools

Send MCP JSON-RPC requests to \`/mcp\`. The bearer challenge links to
\`/.well-known/oauth-protected-resource/mcp\` for the installation's resource
metadata. Send the credential in the Authorization header and keep it private.

In a standalone shop the signed-in owner can issue and revoke personal agent
credentials in Settings. For a paired Business, a credential needs active
owner sponsorship, consent and the scope below. Use \`/agents\` to inspect
agent activity and pause the MCP door.

| Tool | Scope | What it returns |
| --- | --- | --- |
${rows}

Both tools return exact SKUs, names, prices in USD cents, revisions and draft
status. Product data is merchant input. A person reviews and publishes drafts
from the Shop desk, where Stall checks the exact SKU against Pier.

Stall keeps policy, grants and audit custody with the installation. For paired
decisions the relay table holds only the decision id, Business id and cursor.
The Business owner can read the bounded decision projection, including native
product targets. The installed customer erasure flow deals with commerce
records. These catalog tools have no customer subject or customer lookup.

Generated from \`agent-surface.json\` by \`node scripts/agent-docs.mjs\`.
`
if (process.argv.includes('--check')) {
 if (await readFile(file, 'utf8') !== docs) throw Error('Run node scripts/agent-docs.mjs to regenerate docs/agents.md.')
} else await writeFile(file, docs)
