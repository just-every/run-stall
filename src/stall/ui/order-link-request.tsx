import { useState, type FormEvent } from 'react'
import { errorMessage, request } from './api'
import { Notice, Section } from './primitives'

/** Most shoppers buy without an account. This mails them a private link to their own orders. */
export function OrderLinkRequest() {
  const [email, setEmail] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('')
    try { setNotice((await request<{ message: string }>('/api/stall/guest-order/mail', { email })).message) }
    catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <Section title="Find your order">
    <p>Enter the email you ordered with. We send a private link to your newest orders, where you can see their progress or ask for a return, an exchange or a cancellation. You need no account.</p>
    {error && <Notice error>{error}</Notice>}{notice && <Notice>{notice}</Notice>}
    <form className="st-stack" aria-label="Find your order" onSubmit={event => void submit(event)}>
      <label>Order email<input required type="email" autoComplete="email" maxLength={254} value={email} disabled={busy} onChange={event => setEmail(event.target.value)} /></label>
      <div className="st-actions"><button disabled={busy}>{busy ? 'Sending…' : 'Email my order link'}</button></div>
    </form>
  </Section>
}
