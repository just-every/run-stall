import assert from 'node:assert/strict'
import { createPortability, readArchive } from '@runeditrun/rer/modules/portability'
import { portabilityPolicy } from '../../src/stall/portability-policy.mjs'

export async function preClaimsArchive({ db }) {
 // Export the historical D1 with its own policy. The current Worker requires
 // revocation storage, which did not exist when these orders were shipped.
 assert.equal(await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('st_parcel_claims','agent_door_access_revocations')").first(), null)
 const policy = {
  ...portabilityPolicy,
  includeTables: portabilityPolicy.includeTables.filter(name => name !== 'agent_door_access_revocations'),
 }
 const service = await createPortability({ db, policy })
 const id = await service.exports.create()
 let status
 do { status = await service.exports.advance(id, { maxParts: 16 }) } while (status.phase === 'building')
 assert.equal(status.phase, 'complete')
 const records = []
 for await (const record of readArchive(await service.exports.download(id))) records.push(record)
 const ledger = await db.prepare('SELECT name FROM d1_migrations ORDER BY id').all()
 assert.deepEqual(records[0].migrations, ledger.results.map(row => row.name))
 return records
}
