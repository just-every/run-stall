// Lets a journey span several shop days. The Worker under test is unchanged:
// this wraps its entry point and supplies the time each request carries.
export const clockHeader = 'x-test-time'
export const clockModule = worker => `
import worker from ${JSON.stringify(worker)}
import { AsyncLocalStorage } from 'node:async_hooks'
const clock = new AsyncLocalStorage(), System = globalThis.Date
const now = () => clock.getStore() ?? System.now()
globalThis.Date = new Proxy(System, {
 construct: (target, args, type) => args.length ? Reflect.construct(target, args, type) : new target(now()),
 get: (target, key) => key === 'now' ? now : Reflect.get(target, key),
})
export default {
 fetch(request, env, context) {
  const at = System.parse(request.headers.get('${clockHeader}') ?? '')
  const run = () => new URL(request.url).pathname === '/__minute'
   ? Promise.all([worker.scheduled({ scheduledTime: at }, env, context)]).then(() => new Response(null, { status: 204 }))
   : worker.fetch(request, env, context)
  return Number.isFinite(at) ? clock.run(at, run) : run()
 },
}
`
