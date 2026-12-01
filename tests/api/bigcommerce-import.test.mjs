import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installation } from './harness.mjs';

const imports = '/api/stall/imports';
const fixture = name => readFile(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8');
const rejected = preview => preview.diagnostics.filter(item => item.code === 'REJECTED');
const shopProducts = async shop => (await shop.db.prepare('SELECT id,value_json,revision FROM st_products ORDER BY id').all()).results;

async function finish(shop, input, job) {
  for (let batch = 0; job.state === 'applying' && batch < job.total; batch++) {
    job = await shop.api(`${imports}/apply`, input);
  }
  assert.equal(job.state, 'completed');
  return job;
}

test('BigCommerce Modern export stages the supported listings and replays the original job', async t => {
  const shop = await installation();
  t.after(() => shop.close());
  const csv = '\uFEFF' + (await fixture('bigcommerce-products.csv')).replaceAll('\n', '\r\n');
  const input = { csv, namespace: 'north-shop:catalog' };
  const preview = await shop.api(`${imports}/preview`, input);
  assert.equal(preview.plan.mappingVersion, 'stall-bigcommerce-products-v1');
  assert.equal(preview.counts.mapped, 5);
  assert.deepEqual(rejected(preview).map(item => item.location.row), [4, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  assert.match(rejected(preview)[0].message, /Image rows/);
  assert.match(rejected(preview)[1].message, /sku must be nonempty/);
  assert.match(rejected(preview)[3].message, /variants or rules starting on CSV row 10/);
  assert.match(rejected(preview)[5].message, /Duplicate SKU/);
  assert.match(rejected(preview)[7].message, /Duplicate BigCommerce product ID 108/);
  assert.match(rejected(preview)[9].message, /Price must be a positive decimal/);
  assert.deepEqual(await shopProducts(shop), []);
  assert.deepEqual((await shop.api(imports)).jobs, []);
  const mug = preview.plan.entries.find(entry => entry.source.sourceId === '101');
  assert.equal(mug.effects[0].targetId, 'BC-MUG');
  assert.deepEqual(mug.effects[0].value, {
    sku: 'BC-MUG', name: 'Café mug, "Midnight"', description: 'Hand-thrown & glazed.\n\nMade in Québec.',
    unitCents: 2450, active: false,
  });
  const approved = { ...input, fingerprint: preview.fingerprint, excludedRows: rejected(preview).map(item => item.location.row) };
  await shop.api(`${imports}/apply`, { ...approved, excludedRows: [] }, { status: 409 });
  await shop.api(`${imports}/apply`, { ...approved, csv: csv.replace('24.5000', '25.5000') }, { status: 409 });
  const partial = await shop.api(`${imports}/apply`, approved);
  assert.equal(partial.state, 'applying');
  assert.equal(partial.checkpoint, 10);
  const journal = await shop.api(`${imports}/${partial.id}`);
  const original = journal.originals.find(entry => entry.kind === 'artifact');
  assert.equal(original.name, 'bigcommerce-products.csv');
  assert.equal(Buffer.from(original.original.base64, 'base64').toString('utf8'), csv);
  assert.deepEqual(journal.rejectedRows.map(entry => entry.row), approved.excludedRows);
  const job = await finish(shop, approved, partial);
  assert.equal(job.id, partial.id);
  const saved = await shopProducts(shop);
  assert.deepEqual(saved.map(row => row.id), ['0045', 'BC-BOWL', 'BC-MATCHA', 'BC-MUG', 'BC-TRAY']);
  const products = Object.fromEntries(saved.map(row => [row.id, JSON.parse(row.value_json)]));
  assert.equal(products['0045'].description, '');
  assert.equal(products['BC-MATCHA'].name, '抹茶茶碗');
  assert.equal(products['BC-MATCHA'].description, 'Hand finished.');
  assert.equal(products['BC-MATCHA'].unitCents, 8950);
  assert.ok(Object.values(products).every(product => product.active === false));
  assert.deepEqual((await (await shop.request('/api/stall/catalogue')).json()).products, []);
  const replay = await shop.api(`${imports}/preview`, input);
  assert.equal(replay.fingerprint, preview.fingerprint);
  assert.ok(replay.diagnostics.some(item => item.code === 'IMPORT_REPLAY'));
  assert.deepEqual(await shop.api(`${imports}/apply`, { ...approved, fingerprint: replay.fingerprint }), job);
  assert.deepEqual(await shopProducts(shop), saved);
  assert.deepEqual((await shop.api(imports)).jobs.map(item => item.id), [job.id]);
  const undone = await shop.api(`${imports}/${job.id}/undo`, {});
  assert.equal(undone.state, 'undone');
  assert.deepEqual(await shopProducts(shop), []);
});

test('BigCommerce Legacy Bulk Edit export stays within the signed-in Stall installation', async t => {
  const shop = await installation();
  t.after(() => shop.close());
  const other = await installation();
  t.after(() => other.close());
  const csv = await fixture('bigcommerce-bulk-edit.csv');
  const input = { csv };
  const existing = { sku: 'LW-PRESS', name: 'Other shop press', description: '', unitCents: 3500, active: false };
  await other.db.prepare('INSERT INTO st_products (id,value_json,revision) VALUES (?,?,?)')
    .bind(existing.sku, JSON.stringify(existing), 'other-revision').run();
  const otherBefore = await shopProducts(other);
  const preview = await shop.api(`${imports}/preview`, input);
  assert.equal(preview.counts.mapped, 6);
  assert.deepEqual(rejected(preview).map(item => item.location.row), [5, 6, 7, 8, 11, 12, 16]);
  const approved = { ...input, fingerprint: preview.fingerprint, excludedRows: rejected(preview).map(item => item.location.row) };
  await other.api(`${imports}/preview`, input, { as: shop.cookie, status: 401 });
  await other.api(`${imports}/apply`, approved, { as: shop.cookie, status: 401 });
  await other.api(`${imports}/apply`, approved, { status: 409 });
  const job = await finish(shop, approved, await shop.api(`${imports}/apply`, approved));
  assert.equal(job.namespace.split(':')[1], 'bigcommerce-products');
  await other.api(`${imports}/${job.id}`, undefined, { as: shop.cookie, status: 401 });
  const hidden = await other.api(`${imports}/${job.id}`, undefined, { status: 409 });
  assert.equal(hidden.error.code, 'IMPORT_JOB_NOT_FOUND');
  const missing = await other.api(`${imports}/${job.id}/undo`, {}, { status: 409 });
  assert.equal(missing.error.code, 'IMPORT_JOB_NOT_FOUND');
  assert.deepEqual((await other.api(imports)).jobs, []);
  assert.deepEqual(await shopProducts(other), otherBefore);
  const press = (await shopProducts(shop)).find(row => row.id === 'LW-PRESS');
  assert.deepEqual(JSON.parse(press.value_json), {
    sku: 'LW-PRESS', name: 'Café press, "Copper"', description: 'Brushed copper & glass.\n\nServes two.',
    unitCents: 4000, active: false,
  });
  const journal = await shop.api(`${imports}/${job.id}`);
  const original = journal.originals.find(entry => entry.kind === 'artifact');
  assert.equal(original.name, 'bigcommerce-bulk-edit.csv');
  assert.equal(Buffer.from(original.original.base64, 'base64').toString('utf8'), csv);
});

test('BigCommerce resume preserves a same-revision edit to a reviewed SKU', async t => {
  const shop = await installation();
  t.after(() => shop.close());
  const csv = await fixture('bigcommerce-products.csv');
  const existing = { sku: 'BC-TRAY', name: 'Existing draft', description: '', unitCents: 3300, active: false };
  await shop.db.prepare('INSERT INTO st_products (id,value_json,revision) VALUES (?,?,?)')
    .bind(existing.sku, JSON.stringify(existing), 'reviewed-revision').run();
  const preview = await shop.api(`${imports}/preview`, { csv });
  const approved = { csv, fingerprint: preview.fingerprint, excludedRows: rejected(preview).map(item => item.location.row) };
  assert.equal((await shop.api(`${imports}/apply`, approved)).state, 'applying');
  const edited = { ...existing, name: 'Edited since review' };
  await shop.db.prepare('UPDATE st_products SET value_json=? WHERE id=?').bind(JSON.stringify(edited), existing.sku).run();
  await shop.api(`${imports}/apply`, approved, { status: 409 });
  const tray = (await shopProducts(shop)).find(row => row.id === existing.sku);
  assert.deepEqual(JSON.parse(tray.value_json), edited);
});
