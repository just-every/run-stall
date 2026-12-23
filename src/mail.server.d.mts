import type { MailMessage, MailSender } from './modules/operator-auth/index.mjs'
import type { Bindings } from './auth.server'

export function operatorMail(env: Bindings): {
 send(message: Omit<MailMessage, 'html'> & { html?: string; replyTo?: string; kind?: 'auth' | 'transactional' }): Promise<Awaited<ReturnType<MailSender['send']>> & { refusal?: { code: string; reason?: string } }>
} | undefined
