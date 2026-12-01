import { AsyncLocalStorage } from 'node:async_hooks'
import worker from './worker'

// The real HTTP doors run against a deterministic clock, scoped to each test request.
const clock = new AsyncLocalStorage<number>()
const systemNow = Date.now
Date.now = () => clock.getStore() ?? systemNow()

export default {
  ...worker,
  fetch(request: Request, env: unknown) {
    const at = request.headers.get('x-test-shipping-time')
    return at ? clock.run(Date.parse(at), () => worker.fetch(request, env)) : worker.fetch(request, env)
  },
}
