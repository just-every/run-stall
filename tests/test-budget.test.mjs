import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('the budget command counts unsharded journeys and rejects an oversized suite', async () => {
  const root = await mkdtemp(join(tmpdir(), 'stall-test-budget-'));
  const checker = fileURLToPath(new URL('../scripts/check-test-budget.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [checker, ...args], { cwd: root, encoding: 'utf8' });

  try {
    await mkdir(join(root, 'tests/ui'), { recursive: true });
    await writeFile(join(root, 'tests/base.test.mjs'), `
      import { test as scenario } from 'node:test';
      import * as checks from 'node:test';
      checks.it.skip('temporarily disabled', () => {});
      scenario.only('checkout', async context => {
        await context.test('confirms payment', () => {});
        /paid/.test('paid', 'unrelated argument');
      });
    `);
    const within = run();
    assert.equal(within.status, 0, within.stderr);
    assert.match(within.stdout, /Counted tests: 3\b/);

    await writeFile(join(root, 'tests/ui/discovery-journey.mjs'), "await Promise.resolve();\n");
    const unsharded = run('--count');
    assert.equal(unsharded.status, 0, unsharded.stderr);
    assert.match(unsharded.stdout, /Counted tests: 4\b/);

    const cases = Array.from({ length: 500 }, (_, index) => `test('case ${index}', () => {});`).join('\n');
    await writeFile(join(root, 'tests/oversized.test.mjs'), `import test from 'node:test';\n${cases}`);
    const over = run();
    assert.equal(over.status, 1);
    assert.match(over.stderr, /tests exceed the cap/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
