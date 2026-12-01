import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { archive, installation, restore } from './harness.mjs';
import { readCsv } from './csv-reader.mjs';
import { volumeStock } from './volume-stock.mjs';

const example = async name => JSON.parse(await readFile(new URL(`../../examples/saltmarsh-outdoor/${name}.json`, import.meta.url), 'utf8'));

test('Saltmarsh uses native product details, discovery, exports and the General shipping profile', async () => {
 const product = await example('product');
 const profile = await example('shipping-profile');
 const [field] = product.details.customFields;
 const stock = volumeStock([product.sku]);
 const options = {
  bindings: { PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop' },
  outboundService: stock.forward,
 };
 const h = await installation(options);
 let receiving;
 try {
  const search = q => h.api(`/api/stall/discover?${new URLSearchParams({ q })}`, undefined, { as: '' });
  const suggest = q => h.api(`/api/stall/discover/suggest?${new URLSearchParams({ q })}`, undefined, { as: '' });
  const draft = await h.command('product.prepare', product);
  const before = await h.api('/api/stall/state');
  assert.deepEqual(before.products.find(row => row.id === product.sku).value.draft.details.customFields, [field]);
  assert.deepEqual((await search(field.value)).order, []);
  assert.deepEqual((await suggest('closure buc')).suggestions, []);

  const published = await h.command('product.approve', { sku: product.sku, revision: draft.revision });
  const listing = (await h.api('/api/stall/catalogue', undefined, { as: '' })).products.find(row => row.sku === product.sku);
  assert.deepEqual(listing.customFields, [field]);
  assert.deepEqual((await search('ROLL TOP BUCKLE')).order, [product.sku]);
  assert.deepEqual((await search('closure buckle')).order, [product.sku]);
  assert.deepEqual((await suggest('closure buc')).suggestions, [
   { kind: 'product', label: product.name, href: '/shop/sm-dry-10' },
  ]);

  const nextField = { ...field, label: 'Fastener', value: 'Side-release clasp' };
  await h.command('product.prepare', { ...product, revision: published.revision, details: { customFields: [nextField] } });
  assert.deepEqual((await search(nextField.value)).order, []);
  assert.deepEqual((await suggest('fastener clasp')).suggestions, []);
  assert.deepEqual((await search(field.value)).order, [product.sku]);

  const skuLines = [{ sku: product.sku, quantity: 1 }];
  const quote = () => h.api('/api/stall/shipping/quote', { lines: skuLines, postalCode: '04005' }, { as: '' });
  const original = (await quote()).services.find(service => service.code === 'standard');
  assert.notEqual(original.cents, 895);
  const originalProfile = before.shipping.profiles.find(row => row.id === profile.id);
  await h.command('shipping.profile.save', { ...profile, revision: originalProfile.revision });
  const shipped = (await quote()).services.map(({ code, name, cents }) => ({ code, name, cents }));
  assert.deepEqual(shipped, [{ code: 'standard', name: 'Standard ground', cents: 895 }]);

  const records = await h.api('/api/stall/exports/records');
  const exported = records.products.find(row => row.id === product.sku).value;
  assert.deepEqual(exported.details.customFields, [field]);
  assert.deepEqual(exported.draft.details.customFields, [nextField]);
  assert.deepEqual(records.shipping.profiles.find(row => row.id === profile.id).value, profile.value);
  const csv = await h.request('/api/stall/exports/products');
  assert.equal(csv.status, 200);
  const exportRows = readCsv(await csv.text());
  assert.deepEqual(exportRows.map(row => [row.state, JSON.parse(row.details).customFields]), [
   ['current', [field]], ['draft', [nextField]],
  ]);

  receiving = await installation(options);
  const receiverSearch = `/api/stall/discover?${new URLSearchParams({ q: field.value })}`;
  assert.deepEqual((await receiving.api(receiverSearch, undefined, { as: '' })).order, []);
  await receiving.api('/api/stall/exports/records', undefined, { as: h.cookie, status: 401 });

  // An archive preserves the approved and pending revisions plus the shipping profile.
  await restore(receiving, await archive(h));
  const restored = await receiving.api('/api/stall/exports/records');
  assert.deepEqual(restored.products.find(row => row.id === product.sku).value, exported);
  assert.deepEqual(restored.shipping.profiles.find(row => row.id === profile.id).value, profile.value);
  assert.deepEqual((await receiving.api(receiverSearch, undefined, { as: '' })).order, [product.sku]);
 } finally {
  await receiving?.close();
  await h.close();
 }
});

test('native catalog CSV preserves supported catalog fields and names unsupported SKUs during review', async () => {
 const h = await installation();
 let receiving;
 try {
  const product = { ...(await example('product')), active: false };
  const staged = await h.command('product.prepare', product);
  await h.command('product.approve', { sku: product.sku, revision: staged.revision });
  const other = { ...product, sku: 'Archived style 2' };
  await h.command('product.prepare', other);

  const base = '/api/stall/imports';
  const download = await h.request(`${base}/catalog.csv`);
  assert.equal(download.status, 200);
  const csv = await download.text();
  const exported = readCsv(csv);
  assert.deepEqual(exported.map(row => row.ID), [other.sku, product.sku]);

  receiving = await installation();
  const preview = await receiving.api(`${base}/preview`, { csv });
  assert.equal(preview.counts.mapped, 1);
  assert.equal(preview.counts.rejected, 1);
  const rejected = preview.plan.entries.find(entry => entry.rejection);
  assert.equal(rejected.source.sourceId, `product:${other.sku}`);
  assert.match(rejected.rejection, /SKU must use letters, digits/);
  const input = { csv, fingerprint: preview.fingerprint, reviewedAt: preview.reviewedAt };
  await receiving.api(`${base}/apply`, input, { status: 409 });
  const job = await receiving.api(`${base}/apply`, { ...input, excludedRows: [rejected.source.location.row] });
  assert.equal(job.state, 'completed');
  const roundTrip = await receiving.request(`${base}/catalog.csv`);
  assert.equal(roundTrip.status, 200);
  assert.deepEqual(readCsv(await roundTrip.text()), exported.filter(row => row.ID === product.sku));
 } finally {
  await receiving?.close();
  await h.close();
 }
});
