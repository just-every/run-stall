import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('the budget command rejects an over-cap suite even when its journeys have no Verify shard', async () => {
  const root = await mkdtemp(join(tmpdir(), 'stall-test-budget-'));
  const checker = fileURLToPath(new URL('../scripts/check-test-budget.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [checker], { cwd: root, encoding: 'utf8' });

  try {
    await mkdir(join(root, 'tests/ui'), { recursive: true });
    const cases = Array.from({ length: 197 }, (_, index) => `scenario('case ${index}', () => {});`).join('\n');
    await writeFile(join(root, 'tests/base.test.mjs'), `
      import { test as scenario } from 'node:test';
      import * as checks from 'node:test';
      ${cases}
      checks.it.skip('temporarily disabled', () => {});
      scenario.only('checkout', async context => {
        await context.test('confirms payment', () => {});
        /paid/.test('paid', 'unrelated argument');
      });
    `);
    const within = run();
    assert.equal(within.status, 0, within.stderr);

    await writeFile(join(root, 'tests/ui/discovery-journey.mjs'), "await Promise.resolve();\n");
    const over = run();
    assert.equal(over.status, 1);
    assert.match(over.stderr, /tests exceed the cap/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
