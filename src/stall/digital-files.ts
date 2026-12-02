import type { Bindings } from '../auth.server'
import { audit, commit } from './access'
import { encode, rawBytes, safeName } from './files'
import { maxUploadBytes } from './listing'
import { requirePerson, type Actor } from './model'

export async function uploadDigitalFile(env: Bindings, actor: Actor, request: Request) {
 requirePerson(actor)
 const url = new URL(request.url)
 const name = safeName(url.searchParams.get('name')).trim() || 'file'
 const bytes = await rawBytes(request, maxUploadBytes)
 const id = crypto.randomUUID()
 await commit(env.DB, actor, [
  env.DB.prepare('INSERT INTO st_digital_files VALUES(?,?,?,?,?)').bind(id, name, bytes.length, encode(bytes), new Date().toISOString()),
  audit(env.DB, actor, id, 'digital-file.uploaded')
 ])
 return { id, name }
}
