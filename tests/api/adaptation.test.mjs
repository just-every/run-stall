import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { installation } from './harness.mjs';
import { volumeStock } from './volume-stock.mjs';

const example = async name => JSON.parse(await readFile(new URL(`../../examples/saltmarsh-outdoor/${name}.json`, import.meta.url), 'utf8'));

test('Saltmarsh uses native product details, discovery, exports and the General shipping profile', async () => {
 const product = await example('product');
 const profile = await example('shipping-profile');
 const [field] = product.details.customFields;
 const stock = volumeStock([product.sku]);
 const h = await installation({
  bindings: { PIER_ORIGIN: 'https://stock.example.test', PIER_SESSION: 'test-stock-network-edge', PIER_CUSTOMER_ID: 'shop' },
  outboundService: stock.forward,
 });
 try {
  const search = q => h.api(`/api/stall/discover?${new URLSearchParams({ q })}`, undefined, { as: '' });
  const draft = await h.command('product.prepare', product);
  const before = await h.api('/api/stall/state');
  assert.deepEqual(before.products.find(row => row.id === product.sku).value.draft.details.customFields, [field]);
  assert.deepEqual((await search(field.value)).order, []);

  const published = await h.command('product.approve', { sku: product.sku, revision: draft.revision });
  const listing = (await h.api('/api/stall/catalogue', undefined, { as: '' })).products.find(row => row.sku === product.sku);
  assert.deepEqual(listing.customFields, [field]);
  assert.deepEqual((await search('ROLL TOP BUCKLE')).order, [product.sku]);
  assert.deepEqual((await search('closure buckle')).order, [product.sku]);

  const nextField = { ...field, value: 'Side-release clasp' };
  await h.command('product.prepare', { ...product, revision: published.revision, details: { customFields: [nextField] } });
  assert.deepEqual((await search(nextField.value)).order, []);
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
  assert.ok((await csv.text()).includes(JSON.stringify({ customFields: [field] }).replaceAll('"', '""')));
 } finally {
  await h.close();
 }
});
