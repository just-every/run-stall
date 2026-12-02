import { cloudflare } from '@cloudflare/vite-plugin'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { demoSockets } from './src/modules/demo/vite.mjs'
import { archiveOutputGuard } from '@runeditrun/rer/archive-output'
import { legacyMigrationEvidence } from '@runeditrun/rer/portability-evidence'

// Only `vite dev` loads the local-only entry and the checkout's dev key; a build
// keeps src/server.ts and never sees either (rer build checks its output).
const local = (name: string) => process.env[name] ? { [name]: process.env[name] } : {}
const serve = { main: './src/server.dev.ts', vars: { ...local('RER_DEV_ORIGIN'), ...local('RER_DEV_KEY'), ...local('RER_DEV_IDENTITY'), ...local('RER_MODELS_SERVICE'), ...local('RER_MODELS_KEY'), ...local('RER_DEMO'), ...local('RER_DEMO_EXPIRES') } }

// `vite dev` serves only the folders the app is built from (and what they
// import, plus the public run site declaration its identity reads), never the rest of the checkout: not rer's private folders (the dev
// key, installer state), export archives, settings or local data.
const server = { fs: { allow: ['src', 'public', 'node_modules', 'deploy-site.json'], deny: ['**/.rer/**', '**/.seed/**', '**/exports/**', '**/*.rer', '**/first-run.json'] } }

// Company answers can contain unpublished offers. Load them only into the
// Worker, keeping the tracked input outside Vite's public file serving.
const firstRunFile = fileURLToPath(new URL('./src/first-run.json', import.meta.url))
const firstRunModule = 'virtual:stall-first-run'
const companyFirstRun: Plugin = {
  name: 'stall:company-first-run',
  applyToEnvironment: environment => environment.name === 'ssr',
  resolveId: id => id === firstRunModule ? '\0' + id : null,
  async load(id) {
    if (id !== '\0' + firstRunModule) return
    this.addWatchFile(firstRunFile)
    return 'export default JSON.parse(' + JSON.stringify(await readFile(firstRunFile, 'utf8')) + ')'
  },
}

export default defineConfig(({ command, isPreview }) => ({ server, plugins: [demoSockets(), cloudflare({ inspectorPort: false, viteEnvironment: { name: 'ssr' }, persistState: { path: process.env.RER_STATE_DIR ?? '.wrangler/state' }, ...(command === 'serve' && !isPreview ? { config: serve } : process.env.RER_DEV_ORIGIN ? { config: { vars: local('RER_DEV_ORIGIN') } } : {}) }), tanstackStart(), react(), companyFirstRun, legacyMigrationEvidence(), archiveOutputGuard()] }))
