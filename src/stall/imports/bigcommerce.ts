import { currencyCode } from '../market'
import { Buffer } from 'node:buffer';
import { canonicalJson, sha256, type SourceBundle } from '../../modules/import-kit/src/d1/index';
import { parseCSV, productPriceCents } from './csv';
import { plainDescription } from './description';
import { importError, stableId, validateProductValue } from './validation';

export const bigCommerceMapping = 'stall-bigcommerce-products-v1';
export const bigCommerceRejectedKind = 'bigcommerce-product-rejected';

const modern = { item: 'Item', id: 'ID', type: 'Type', skus: ['SKU'], name: 'Name', description: 'Description' };
const legacy = {
  item: 'Item Type', id: 'Product ID', type: 'Product Type', skus: ['Product Code/SKU', 'Product SKU'],
  name: 'Product Name', description: 'Product Description',
};

export function bigCommerceFile(csv: string): boolean {
  if (typeof csv !== 'string') return false;
  const header = csv.trimStart().split(/[\r\n]/, 1)[0];
  return /(?:^|,)"?Item(?: Type)?"?(?:,|$)/.test(header);
}

function count(counts: Map<string, number>, value: string) {
  if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
}

export function bigCommerceSource(csv: string, namespace = 'bigcommerce-products'): SourceBundle {
  stableId(namespace, 'namespace');
  if (typeof csv !== 'string' || csv.length > 256 * 1024) importError('CSV_SIZE', 'CSV must be UTF-8 text of at most 256 KiB.');
  const bytes = Buffer.from(csv, 'utf8');
  if (bytes.length > 256 * 1024 || bytes.toString('utf8') !== csv) importError('CSV_SIZE', 'CSV must be valid UTF-8 text of at most 256 KiB.');
  const rows = parseCSV(csv, true);
  const headers = rows.shift()?.cells ?? [];
  const format = headers.includes(modern.item) ? modern : legacy;
  const skuHeaders = format.skus.filter(header => headers.includes(header));
  if (new Set(headers).size !== headers.length || skuHeaders.length !== 1 ||
      [format.item, format.id, format.type, format.name, format.description, 'Price'].some(header => !headers.includes(header)))
    importError('CSV_HEADERS', 'Use a BigCommerce Products export from the Modern experience or the Legacy Bulk Edit template, with its original column names.');
  if (!rows.length) importError('CSV_EMPTY', 'Supply at least one product.');
  const columns = new Map(headers.map((header, index) => [header, index]));
  const productIds = new Map<string, number>(), skus = new Map<string, number>();
  const optionRows = new Map<number, number>();
  let parent: number | undefined;
  const entries = rows.map(({ cells, row }) => {
    if (cells.length !== headers.length) importError('CSV_COLUMNS', `CSV row ${row} must have ${headers.length} columns.`);
    const read = (header: string) => cells[columns.get(header) ?? -1] ?? '';
    const item = read(format.item).trim().toLowerCase();
    const id = read(format.id).trim(), sku = read(skuHeaders[0]);
    if (item === 'product') {
      parent = row;
      count(productIds, id);
      count(skus, sku.trim().toLowerCase());
    } else if (parent !== undefined && ['variant', 'sku', 'rule'].includes(item)) {
      if (!optionRows.has(parent)) optionRows.set(parent, row);
    }
    return { read, row, item, id, sku };
  });
  const hash = sha256(bytes);
  const artifact = format === modern ? 'bigcommerce-products.csv' : 'bigcommerce-bulk-edit.csv';
  const records = entries.map(({ read, row, item, id, sku }) => {
    const source = { namespace, artifactHash: hash, location: { artifact, row } };
    let payload, kind = 'bigcommerce-product', sourceId = id;
    try {
      if (item !== 'product') {
        const description = read(format.item).trim();
        importError('BIGCOMMERCE_ROW', description ? `BigCommerce ${description} rows are outside the product mapping.` : 'Missing BigCommerce item type.');
      }
      if (!/^[1-9][0-9]{0,19}$/.test(id)) importError('BIGCOMMERCE_ROW', `Missing or invalid BigCommerce ${format.id}.`);
      if (productIds.get(id)! > 1) importError('BIGCOMMERCE_ROW', `Duplicate BigCommerce product ID ${id}. Keep one product row per ID.`);
      if (skus.get(sku.trim().toLowerCase())! > 1) importError('BIGCOMMERCE_ROW', `Duplicate SKU ${sku} in the export. Keep one product row per SKU.`);
      if (optionRows.has(row)) importError('BIGCOMMERCE_ROW', `This product has variants or rules starting on CSV row ${optionRows.get(row)}. Import single-SKU products only.`);
      const optionSet = read('Option Set').trim();
      if ((optionSet && !/^none$/i.test(optionSet)) ||
          /^(?:variants?|by option)$/i.test((read('Inventory Tracking') || read('Track Inventory')).trim()))
        importError('BIGCOMMERCE_ROW', 'This product uses options or variant inventory tracking. Import single-SKU products only.');
      const type = read(format.type).trim().toLowerCase();
      if (type !== 'physical' && !(format === legacy && type === 'p'))
        importError('BIGCOMMERCE_ROW', `Only physical products are supported. Found ${type || 'a blank product type'}.`);
      payload = validateProductValue({
        sku: stableId(sku), name: read(format.name).trim(), description: plainDescription(read(format.description)).replace(/\r\n?/g, '\n'),
        unitCents: productPriceCents(read('Price').trim().replace(/(\.\d{2})0+$/, '$1'), 'Price'), active: false,
      });
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string' ||
          !['BIGCOMMERCE_ROW', 'PRODUCT_FIELD', 'PRODUCT_ID', 'PRODUCT_DESCRIPTION', 'PRODUCT_PRICE', 'CSV_PRICE'].includes(error.code)) throw error;
      kind = bigCommerceRejectedKind;
      sourceId = `csv-row-${row}`;
      payload = { rejection: error.message };
    }
    return { ...source, kind, sourceId, payload, payloadHash: sha256(canonicalJson(payload)) };
  });
  return {
    records,
    diagnostics: [
      { severity: 'warning', code: 'IMPORT_DRAFTS_ONLY', message: 'All imported products remain unpublished. A human must approve each product after Pier SKU validation.' },
      { severity: 'warning', code: 'BIGCOMMERCE_COVERAGE', message: `Only SKU, name, description and base ${currencyCode} Price become listing values. The original CSV retains other fields, including sale prices, stock, categories, dates and media references.` },
    ],
    artifacts: [{ name: artifact, sha256: hash, size: bytes.length, original: { status: 'available', base64: bytes.toString('base64') } }],
  };
}
