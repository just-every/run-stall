import { createMailSender } from './modules/mail/index.mjs'

const word = value => typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : undefined
/** The relay's own short code for a refusal. Nothing else of an error body is read or kept. */
async function refusalOf(response) {
 const body = await response.json().catch(() => null), error = body?.error
 const code = word(body?.code) ?? word(error?.code) ?? word(error), reason = word(body?.reason) ?? word(error?.reason)
 return code && { code, ...(reason ? { reason } : {}) }
}

export function operatorMail(env) {
 if (env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true') {
  return createMailSender({ provider: 'development', mode: 'development' })
 }
 // MAIL_PROVIDER=none: the shop runs without outbound mail; no sender exists and nothing is sent (mail_off).
 if (!env.MAIL_PROVIDER || env.MAIL_PROVIDER === 'development' || env.MAIL_PROVIDER === 'none') return undefined
 return {
  async send(message) {
   let refusal
   const relay = env.MAIL_PROVIDER === 'rer' ? { fetch: async (url, init) => {
    const response = await fetch(url, init)
    if (response.status === 403) refusal = await refusalOf(response.clone())
    return response
   } } : {}
   const result = await createMailSender({ provider: env.MAIL_PROVIDER, mode: 'production', apiKey: env.MAIL_API_KEY, ...(env.MAIL_PROVIDER === 'rer' ? { relayUrl: env.MAIL_RELAY_URL } : {}), ...(env.MAIL_PROVIDER === 'cloudflare' ? { accountId: env.MAIL_ACCOUNT_ID } : {}) }, relay).send(message)
   return result.status === 'rejected' && refusal ? { ...result, refusal } : result
  },
 }
}
