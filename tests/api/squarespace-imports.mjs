import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { installation } from './harness.mjs';

const base = '/api/stall/imports';
const products = async shop => (await shop.api('/api/stall/state')).products;

test('MIGRATE-002: Squarespace Products CSV stages reviewed drafts with replay, custody, undo and shop isolation', async t => {
  const merchant = await installation({ bindings: { OWNER_EMAIL: 'owner@merchant.example.test' } });
  t.after(() => merchant.close());
  const other = await installation({ bindings: { OWNER_EMAIL: 'owner@other.example.test' } });
  t.after(() => other.close());

  const fixture = await readFile(new URL('../../fixtures/squarespace-products.csv', import.meta.url), 'utf8');
  const csv = '\uFEFF' + fixture.replaceAll('\n', '\r\n');
  const input = { csv, namespace: 'studio:2026' };
  await merchant.api(`${base}/preview`, input, { as: '', status: 401 });
  const preview = await merchant.api(`${base}/preview`, input);
  assert.equal(preview.plan.mappingVersion, 'stall-squarespace-products-v1');
  assert.equal(preview.counts.input, 18);
  assert.equal(preview.counts.mapped, 10);
  assert.equal(preview.counts.rejected, 8);
  const rejected = preview.diagnostics.filter(item => item.code === 'REJECTED');
  assert.deepEqual(rejected.map(item => item.location.row), [13, 14, 15, 16, 17, 18, 19, 20]);
  const reasons = [/Only Physical/, /options/, /options/, /Duplicate SKU/, /Duplicate SKU/, /SKU must be nonempty/, /USD decimal/, /Sale Price/];
  rejected.forEach((item, index) => assert.match(item.message, reasons[index]));
  const coverage = preview.diagnostics.filter(item => item.code.startsWith('IMPORT_SQUARESPACE_'));
  assert.match(coverage.find(item => item.code === 'IMPORT_SQUARESPACE_COLUMNS').message, /Product Page, Product URL.*On Sale, Stock.*Visible, Hosted Image URLs/);
  assert.match(coverage.find(item => item.code === 'IMPORT_SQUARESPACE_SALE').message, /Regular Price.*inactive Sale Price/);
  assert.match(coverage.find(item => item.code === 'IMPORT_SQUARESPACE_COVERAGE').message, /image alt text.*refunds.*redirects/);
  assert.deepEqual(await products(merchant), []);
  assert.deepEqual((await merchant.api(base)).jobs, []);

  const malformed = await merchant.api(`${base}/preview`, { csv: fixture.split('\n')[0] + '\nshort,row\n' }, { status: 409 });
  assert.match(malformed.error.message, /row 2.*26 columns/);
  const modern = fixture.replace(/^.*$/m, header => header.replace(',SKU,', ',SKU,GTIN,MPN,'))
    .split('\n').filter(line => line.includes('SQ-SPOON-03') || line.includes('Product ID'));
  modern[1] = modern[1].replace(',SQ-SPOON-03,', ',SQ-SPOON-03,0012345678905,MAPLE-03,');
  const modernPreview = await merchant.api(`${base}/preview`, { csv: modern.join('\n') });
  assert.equal(modernPreview.counts.mapped, 1);
  assert.match(modernPreview.plan.namespace, /^stall-squarespace-products-v1:squarespace-products:/);
  assert.match(modernPreview.diagnostics.find(item => item.code === 'IMPORT_SQUARESPACE_COLUMNS').message, /GTIN, MPN/);

  const excludedRows = rejected.map(item => item.location.row);
  const approved = { ...input, fingerprint: preview.fingerprint, excludedRows };
  await merchant.api(`${base}/apply`, { ...approved, excludedRows: excludedRows.slice(1) }, { status: 409 });
  await merchant.api(`${base}/apply`, { ...approved, csv: csv.replace('28.50', '29.50') }, { status: 409 });
  const first = await merchant.api(`${base}/apply`, approved);
  assert.equal(first.state, 'applying');
  const pendingReplay = await merchant.api(`${base}/preview`, input);
  assert.equal(pendingReplay.existingJob.id, first.id);
  assert.equal(pendingReplay.fingerprint, first.fingerprint);
  const job = await merchant.api(`${base}/apply`, approved);
  assert.equal(job.state, 'completed');
  assert.equal(job.id, first.id);
  const imported = await products(merchant);
  assert.equal(imported.length, 10);
  assert.ok(imported.every(item => item.value.active === false));
  const bySku = new Map(imported.map(item => [item.id, item.value]));
  assert.deepEqual(bySku.get('SQ-MUG-01'), {
    sku: 'SQ-MUG-01', name: 'Crème brûlée mug, "Dawn"',
    description: 'Hand-thrown & glazed.\n\nFired 2026-09-14 in Santa Fe.',
    unitCents: 2850, active: false,
  });
  assert.equal(bySku.get('SQ-LINEN-02').unitCents, 1875, 'active sale price is used');
  assert.equal(bySku.get('SQ-SPOON-03').unitCents, 1520, 'inactive sale price is ignored');
  assert.equal(bySku.get('SQ-SPOON-03').description, '');
  assert.equal(bySku.get('SQ-BOWL-04').name, '抹茶 bowl');
  assert.deepEqual((await merchant.api('/api/stall/catalogue')).products, []);
  const journal = await merchant.api(`${base}/${job.id}`);
  assert.deepEqual(journal.sourceWarnings, coverage);
  assert.deepEqual(journal.rejectedRows.map(item => item.row), excludedRows);
  assert.equal(journal.originals[0].name, 'squarespace-products.csv');
  assert.equal(Buffer.from(journal.originals[0].original.base64, 'base64').toString('utf8'), csv);
  const replay = await merchant.api(`${base}/preview`, input);
  assert.equal(replay.existingJob.id, job.id);
  assert.deepEqual(await merchant.api(`${base}/apply`, { ...approved, fingerprint: replay.fingerprint }), job);
  assert.deepEqual((await merchant.api(base)).jobs, [job]);
  assert.deepEqual(await products(merchant), imported, 'replay preserves native values and revisions');

  await other.api(`${base}/preview`, input, { as: merchant.cookie, status: 401 });
  assert.equal((await other.api(`${base}/${job.id}`, undefined, { status: 409 })).error.code, 'IMPORT_JOB_NOT_FOUND');
  assert.deepEqual((await other.api(base)).jobs, []);
  assert.deepEqual(await products(other), []);
  await other.command('product.prepare', { sku: 'SQ-MUG-01', name: 'Other company’s draft', description: '', unitCents: 800, active: false });
  const otherProducts = await products(other);
  const otherPreview = await other.api(`${base}/preview`, input);
  assert.equal(otherPreview.existingJob, undefined);
  assert.notEqual(otherPreview.fingerprint, job.fingerprint);
  assert.equal(otherPreview.counts.mapped, 9);
  const protectedRow = otherPreview.diagnostics.find(item => item.code === 'REJECTED' && item.location.row === 2);
  assert.match(protectedRow.message, /SQ-MUG-01.*work prepared or approved/);
  await other.api(`${base}/apply`, approved, { status: 409 });
  assert.deepEqual(await products(other), otherProducts);

  await merchant.command('shipping.profile.save', { id: 'studio', value: { name: 'Studio', services: [{ code: 'standard', name: 'Standard', rate: { type: 'flat', cents: 600 } }] } });
  const assignment = { assignments: [{ sku: 'SQ-MUG-01', profile: 'studio' }] };
  const assignmentReview = await merchant.command('shipping.assign', assignment);
  await merchant.command('shipping.assign', { ...assignment, fingerprint: assignmentReview.fingerprint });
  await merchant.command('collection.save', { handle: 'studio', title: 'Studio', description: '', kind: 'manual', published: false, skus: ['SQ-LINEN-02'] });
  let reversed = await merchant.api(`${base}/${job.id}/undo`, {});
  for (let batch = 0; reversed.state === 'undoing' && batch < 18; batch++) {
    reversed = await merchant.api(`${base}/${job.id}/undo`, {});
  }
  assert.equal(reversed.state, 'undone');
  assert.deepEqual((await products(merchant)).map(item => item.value).sort((a, b) => a.sku.localeCompare(b.sku)), [bySku.get('SQ-LINEN-02'), bySku.get('SQ-MUG-01')]);
  const undoneJournal = await merchant.api(`${base}/${job.id}`);
  const kept = undoneJournal.undoReport.dispositions.find(item => item.targetId === 'SQ-MUG-01');
  assert.equal(kept.disposition, 'retained');
  assert.equal(kept.protectedBy[0].cause.table, 'st_shipping_assignments');
  assert.equal(undoneJournal.undoReport.dispositions.find(item => item.targetId === 'SQ-LINEN-02').protectedBy[0].cause.table, 'st_collections');
  assert.equal((await merchant.api('/api/stall/state')).shipping.assignments['SQ-MUG-01'], 'studio');
  assert.deepEqual(await products(other), otherProducts);
});

test('MIGRATE-002: a variant claimed in Stall during a paused import blocks resume and appears in a fresh review', async t => {
  const shop = await installation();
  t.after(() => shop.close());
  const fixture = await readFile(new URL('../../fixtures/squarespace-products.csv', import.meta.url), 'utf8');
  const lateProduct = fixture.match(/^[^\n]*SQ-HOOK-10[^\n]*\n/m)[0];
  const csv = fixture.replace(lateProduct, '') + lateProduct;
  const preview = await shop.api(`${base}/preview`, { csv });
  const excludedRows = preview.plan.entries.filter(entry => entry.rejection).map(entry => entry.source.location.row);
  const input = { csv, fingerprint: preview.fingerprint, excludedRows };
  const pending = await shop.api(`${base}/apply`, input);
  assert.equal(pending.state, 'applying');
  assert.equal(pending.checkpoint, 10);
  const native = await shop.command('product.prepare', {
    sku: 'NATIVE-HOOK', name: 'Native hook', description: '', unitCents: 800, active: false,
    details: { options: [{ name: 'Size', values: ['Small'] }], variants: [{ sku: 'SQ-HOOK-10', options: { Size: 'Small' } }] },
  });
  const refused = await shop.api(`${base}/apply`, input, { status: 409 });
  assert.match(refused.error.message, /now uses this SKU as a variant.*new source namespace/);
  assert.equal((await shop.api(`${base}/${pending.id}`)).job.checkpoint, pending.checkpoint);
  assert.ok(!(await products(shop)).some(row => row.id === 'SQ-HOOK-10'));
  const revised = await shop.api(`${base}/preview`, { csv, namespace: 'after-catalog-edit' });
  const conflict = revised.plan.entries.find(entry => entry.source.location.row === 20);
  assert.match(conflict.rejection, /SQ-HOOK-10.*already used by NATIVE-HOOK/);
  const catalog = await products(shop);
  assert.deepEqual(catalog.find(row => row.id === native.id).value, native.value);
});
