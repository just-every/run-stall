import { currencyCode } from '../market'
import { Buffer } from 'node:buffer';
import { canonicalJson, sha256, type SourceBundle } from '../../modules/import-kit/src/d1/index';
import { parseCSV } from './csv';
import { plainDescription } from './description';
import { importError, stableId, validateProductValue } from './validation';

export const squarespaceMapping = 'stall-squarespace-products-v1';
const namespaceDefault = 'squarespace-products';
const artifact = 'squarespace-products.csv';
const optionHeaders = ['Option Name 1', 'Option Value 1', 'Option Name 2', 'Option Value 2', 'Option Name 3', 'Option Value 3'] as const;
const requiredHeaders = ['Product ID', 'Variant ID', 'Product Type', 'Product URL', 'Title', 'Description', 'SKU', ...optionHeaders, 'Price', 'Sale Price', 'On Sale'] as const;
const mappedHeaders = new Set(['Title', 'Description', 'SKU', 'Price', 'Sale Price']);
type Field = typeof requiredHeaders[number];

export function isSquarespaceProductCSV(csv: string): boolean {
  return typeof csv === 'string' && /(?:^|,)"?Product Type(?: \[Non Editable\])?"?(?:,|$)/i.test(csv.replace(/^\uFEFF/, '').split(/[\r\n]/, 1)[0]);
}

function priceCents(value: string, field: 'Price' | 'Sale Price'): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) importError('CSV_PRICE', `${field} must be a ${currencyCode} decimal with at most two decimal places.`);
  const [whole, fraction = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > 100_000_000) importError('CSV_PRICE', `${field} must be from 0.01 through 1,000,000.00 ${currencyCode}.`);
  return cents;
}

function countValues(values: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

const rowErrors = new Set(['CSV_TYPE', 'CSV_VARIANTS', 'CSV_DUPLICATE', 'CSV_PRICE', 'CSV_SALE', 'PRODUCT_FIELD', 'PRODUCT_ID', 'PRODUCT_DESCRIPTION']);

export function squarespaceProductSource(csv: string, namespace = namespaceDefault): SourceBundle {
  stableId(namespace, 'namespace');
  if (typeof csv !== 'string' || csv.length > 256 * 1024) importError('CSV_SIZE', 'CSV must be UTF-8 text of at most 256 KiB.');
  const bytes = Buffer.from(csv, 'utf8');
  if (bytes.length > 256 * 1024 || bytes.toString('utf8') !== csv) importError('CSV_SIZE', 'CSV must be valid UTF-8 text of at most 256 KiB.');
  const rows = parseCSV(csv, true);
  const headers = rows.shift()?.cells.map(header => header.trim().replace(/ \[Non Editable\]$/i, '')) ?? [];
  const columns = new Map(headers.map((header, index) => [header, index]));
  if (columns.size !== headers.length || !requiredHeaders.every(header => columns.has(header))) {
    importError('CSV_HEADERS', 'Use the original Squarespace Products CSV with unique column names, including Product ID, Variant ID, Product Type and the product, option and price columns.');
  }
  if (!rows.length) importError('CSV_EMPTY', 'Supply at least one product.');
  const field = (cells: string[], name: Field) => cells[columns.get(name)!];
  const parsed = rows.map(({ cells, row }) => {
    if (cells.length !== headers.length) importError('CSV_COLUMNS', `CSV row ${row} must have ${headers.length} columns.`);
    const type = field(cells, 'Product Type').trim().toUpperCase();
    const title = field(cells, 'Title').trim();
    const sku = field(cells, 'SKU').trim();
    const variantId = field(cells, 'Variant ID').trim();
    return {
      cells, row, type, title, sku, variantId, productId: field(cells, 'Product ID').trim(),
      continuation: !!(sku || variantId) && !type && !title && !field(cells, 'Product URL').trim(),
    };
  });
  const products = countValues(parsed.map(row => row.productId));
  const variants = countValues(parsed.map(row => row.variantId));
  const skus = countValues(parsed.map(row => row.sku));
  const hash = sha256(bytes);
  const omittedColumns = new Set<number>();
  let activeSales = 0;
  let inactiveSales = 0;
  const records: SourceBundle['records'] = parsed.map(({ cells, row, type, title, sku, productId, variantId, continuation }, index) => {
    const location = { artifact, row };
    try {
      const next = parsed[index + 1];
      if (continuation || (next?.continuation && (!next.productId || next.productId === productId)) || optionHeaders.some(name => field(cells, name).trim())) {
        importError('CSV_VARIANTS', 'Products with options and their variant rows require separate catalog preparation.');
      }
      if (type !== 'PHYSICAL') importError('CSV_TYPE', 'Only Physical products can be staged. Services and missing product types are excluded.');
      if ((products.get(productId) ?? 0) > 1) importError('CSV_DUPLICATE', 'Duplicate Product ID or multi-row product. Review the original Squarespace product.');
      if ((variants.get(variantId) ?? 0) > 1) importError('CSV_DUPLICATE', 'Duplicate Variant ID. Review the original Squarespace variant.');
      const productSku = stableId(sku, 'SKU');
      if ((skus.get(productSku) ?? 0) > 1) importError('CSV_DUPLICATE', 'Duplicate SKU. Each product must have a distinct Pier SKU.');
      let unitCents = priceCents(field(cells, 'Price').trim(), 'Price');
      const onSale = field(cells, 'On Sale').trim().toLowerCase();
      if (onSale && onSale !== 'yes' && onSale !== 'no') importError('CSV_SALE', 'On Sale must be Yes, No or blank.');
      if (onSale === 'yes') {
        const saleCents = priceCents(field(cells, 'Sale Price').trim(), 'Sale Price');
        if (saleCents >= unitCents) importError('CSV_SALE', 'Sale Price must be lower than Price when On Sale is Yes.');
        unitCents = saleCents;
      }
      const payload = validateProductValue({
        sku: productSku, name: title, description: plainDescription(field(cells, 'Description').replace(/\r\n?/g, '\n')), unitCents, active: false,
      });
      cells.forEach((value, column) => {
        if (!mappedHeaders.has(headers[column]) && value.trim()) omittedColumns.add(column);
      });
      if (onSale === 'yes') activeSales++;
      else if (field(cells, 'Sale Price').trim()) inactiveSales++;
      return { namespace, kind: 'squarespace-product', sourceId: productSku, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: hash, location };
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string' || !rowErrors.has(error.code)) throw error;
      const payload = { rejection: error.message };
      return { namespace, kind: 'squarespace-product-rejected', sourceId: `csv-row-${row}`, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: hash, location };
    }
  });
  const omitted = headers.filter((_, column) => omittedColumns.has(column));
  return {
    records,
    artifacts: [{ name: artifact, sha256: hash, size: bytes.length, original: { status: 'available', base64: bytes.toString('base64') } }],
    diagnostics: [
      { severity: 'warning', code: 'IMPORT_DRAFTS_ONLY', message: 'All imported products remain unpublished. A human must approve each product after Pier SKU validation.' },
      { severity: 'warning', code: 'IMPORT_SQUARESPACE_FIELDS', message: `Only SKU, title, plain-text description and the effective price are staged. Confirm the source store used ${currencyCode}. The original CSV retains description formatting and unstaged fields.` },
      ...(omitted.length ? [{ severity: 'warning' as const, code: 'IMPORT_SQUARESPACE_COLUMNS', message: `Populated columns kept only in the original CSV: ${omitted.join(', ')}.` }] : []),
      ...(activeSales || inactiveSales ? [{ severity: 'warning' as const, code: 'IMPORT_SQUARESPACE_SALE', message: `Active Sale Price becomes the draft price on ${activeSales} rows. Regular Price on those rows and inactive Sale Price on ${inactiveSales} rows are kept only in the original CSV.` }] : []),
      { severity: 'warning', code: 'IMPORT_SQUARESPACE_COVERAGE', message: 'The Products CSV omits additional product information, reviews, featured images, image alt text and variant images. This import also leaves variants, services, customers, orders, refunds, content and redirects outstanding.' },
    ],
  };
}
