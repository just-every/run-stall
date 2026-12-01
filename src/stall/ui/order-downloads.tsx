import { useEffect, useState, type MouseEvent } from 'react'
import { errorMessage, request } from './api'
import { Notice } from './primitives'

type Download = {
 name: string; fileName: string; remaining: number; expiresAt: string
 state: 'available' | 'refunded' | 'expired' | 'exhausted'; url?: string
}

export function OrderDownloads({ orderId, token, offerSignIn = false }: { orderId: string; token?: string; offerSignIn?: boolean }) {
 const path = '/api/stall/downloads/' + encodeURIComponent(orderId)
 const [downloads, setDownloads] = useState<Download[]>(), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false)
 const headers: Record<string, string> = token ? { 'X-Stall-Order-Token': token } : {}
 const read = () => request<{ downloads: Download[] }>(path, undefined, 'GET', headers)
 useEffect(() => {
  let active = true
  void read().then(result => { if (active) setDownloads(result.downloads) })
   .catch(error => { if (active) setProblem(errorMessage(error)) })
  return () => { active = false }
 }, [path, token])

 async function download(event: MouseEvent<HTMLAnchorElement>, item: Download) {
  event.preventDefault()
  if (!item.url || busy) return
  setBusy(true)
  setProblem('')
  try {
   const response = await fetch(item.url, { credentials: 'same-origin', headers, cache: 'no-store' })
   if (!response.ok) {
    const failure = await response.json<{error?: {message?: string}}>().catch(() => null)
    throw new Error(failure?.error?.message ?? 'The file could not be downloaded.')
   }
   const href = URL.createObjectURL(await response.blob()), link = document.createElement('a')
   link.href = href
   link.download = item.fileName
   link.click()
   setTimeout(() => URL.revokeObjectURL(href), 1000)
  } catch (error) {
   setProblem(errorMessage(error))
  } finally {
   try { setDownloads((await read()).downloads) } catch { /* Keep the download result visible. */ }
   setBusy(false)
  }
 }
 return <section className="st-stack" aria-label="Downloads">
  <h3>Downloads</h3>
  {!downloads && !problem && <p role="status">Checking your downloads…</p>}
  {problem && <Notice error>{problem}{offerSignIn && !downloads && <> <a href={'/signin?returnTo=' + encodeURIComponent('/order?checkout=success&orderId=' + orderId)}>Sign in with your order email</a></>}</Notice>}
  {downloads?.map((item, index) => <div className="st-stack" key={index}>
   <strong>{item.name}</strong>
   {item.url ? <><a href={item.url} download={item.fileName} aria-disabled={busy} onClick={event => void download(event, item)}>Download {item.fileName}</a><small>{item.remaining} download{item.remaining === 1 ? '' : 's'} left · expires <time dateTime={item.expiresAt}>{new Date(item.expiresAt).toLocaleString()}</time></small></>
    : <p className="st-small">{item.state === 'refunded' ? 'Download access was revoked after a refund.' : item.state === 'expired' ? 'The download link has expired.' : 'The download limit has been reached.'}</p>}
  </div>)}
 </section>
}
