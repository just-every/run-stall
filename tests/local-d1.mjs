import { spawn } from 'node:child_process'
import { once } from 'node:events'

export async function applyLocalMigrations(persist, config, env = process.env) {
  const migration = spawn(process.execPath, [
    'node_modules/wrangler/bin/wrangler.js', 'd1', 'migrations', 'apply', 'foundation',
    '--local', '--persist-to', persist, '--config', config,
  ], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, CI: '1', WRANGLER_SEND_METRICS: 'false' } })
  // Wrangler redraws its status table after each migration. Drain it without
  // buffering the full output, and keep both diagnostic tails for failures.
  const tailLength = 16_384
  let migrationOutput = '', migrationError = ''
  migration.stdout.setEncoding('utf8').on('data', chunk => {
    migrationOutput = (migrationOutput + chunk).slice(-tailLength)
  })
  migration.stderr.setEncoding('utf8').on('data', chunk => {
    migrationError = (migrationError + chunk).slice(-tailLength)
  })
  const [status, signal] = await once(migration, 'close')
  if (status !== 0) {
    const reason = signal ? `signal ${signal}` : `exit ${status}`
    throw new Error(`Local D1 migration failed (${reason}).
${migrationOutput.trimEnd()}
${migrationError.trimEnd()}`)
  }
}
