import worker from './worker'
import { withDevIdentity } from '@runeditrun/rer/modules/operator-auth/dev'
import { authConfig, runtimeBindings } from '../../src/auth.server'
export default withDevIdentity(worker, { bindings: runtimeBindings, config: authConfig })
