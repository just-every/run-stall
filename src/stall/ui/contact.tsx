import { useEffect, useRef, useState, type FormEvent } from 'react'
import { HydrationUnit } from '../../base/hydration/unit'
import { errorMessage, request } from './api'
import { Chrome, Notice } from './primitives'

export function Contact() {
 const submissionId = useRef<string>(null)
 const [ready, setReady] = useState(false)
 const [busy, setBusy] = useState(false)
 const [received, setReceived] = useState(false)
 const [error, setError] = useState('')
 useEffect(() => { setReady(true) }, [])

 async function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  if (!ready || busy) return
  const form = event.currentTarget
  const fields = new FormData(form)
  submissionId.current ??= crypto.randomUUID()
  setBusy(true)
  setError('')
  setReceived(false)
  try {
   await request('/api/stall/contact', { ...Object.fromEntries(fields), submissionId: submissionId.current })
   form.reset()
   submissionId.current = null
   setReceived(true)
  } catch (error) { setError(errorMessage(error)) }
  finally { setBusy(false) }
 }

 return <div className="st-app st-store"><Chrome current="contact" /><main id="main" className="st-store-main st-store-narrow">
  <HydrationUnit><header className="st-store-heading"><h1 id="contact-title">Contact the shop</h1><p>Send a question to the shop. Include an order reference if you have one.</p></header></HydrationUnit>
  <HydrationUnit><form method="post" className="st-panel st-stack" aria-labelledby="contact-title" onSubmit={event => void submit(event)}>
   <label>Your email <input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
   <label>Order reference (optional) <input name="orderReference" maxLength={100} /></label>
   <label>Message <textarea name="message" rows={6} maxLength={4000} required /></label>
   <div hidden aria-hidden="true"><label>Website <input name="website" tabIndex={-1} autoComplete="off" /></label></div>
   {error && <Notice error>{error}</Notice>}
   {received && <Notice>Your message was received.</Notice>}
   <div className="st-actions"><button type="submit" disabled={!ready || busy}>{busy ? 'Sending…' : 'Send message'}</button></div>
  </form></HydrationUnit>
 </main></div>
}
