import { currencyCode } from '../market'
import { canonicalJson, sha256, type SourceBundle } from '../../modules/import-kit/src/d1/index';
import { isProductCSVValueError, parseCSV, productCSVBytes, productPriceCents } from './csv';
import { plainDescription } from './description';
import { importError, stableId, validateProductValue } from './validation';

export const wooCommerceMapping = 'stall-woocommerce-products-v1';
export const defaultNamespace = 'woocommerce-products';
const requiredHeaders = ['ID', 'Type', 'SKU', 'Name', 'Regular price'] as const;
const mappedColumns = new Set<string>([...requiredHeaders, 'Description', 'Short description']);
export const wooCommerceCoverageCode = 'IMPORT_WOOCOMMERCE_FIELD';

/**
 * One cell as WooCommerce meant it. Its export puts an apostrophe before
 * spreadsheet-sensitive text and writes a line break as a backslash and an n.
 */
export const sourceText = (cell: string) => cell.replace(/^'(?=[=+@-])/, '').replace(/(\\\\|\\)n/g, (_, slashes) => slashes.length === 2 ? '\\n' : '\n').trim();

export function wooCommerceProductFile(csv: unknown, limit = 256 * 1024): boolean {
  if (typeof csv !== 'string' || csv.length > limit) return false;
  const firstLine = csv.split(/[\r\n]/, 1)[0];
  const headers = parseCSV(firstLine)[0]?.cells;
  return !!headers?.includes('Type') && (headers.includes('ID') || headers.includes('Regular price'));
}

export function wooCommerceProductSource(csv: string, namespace = defaultNamespace): SourceBundle {
  stableId(namespace, 'namespace');
  const bytes = productCSVBytes(csv);
  const rows = parseCSV(csv, true);
  const headers = rows.shift()?.cells ?? [];
  const columns = new Map(headers.map((header, index) => [header, index]));
  if (headers.length !== columns.size) importError('CSV_HEADERS', 'WooCommerce CSV column names must be unique.');
  const missing = requiredHeaders.filter(header => !columns.has(header));
  if (missing.length) importError('CSV_HEADERS', `WooCommerce Products export is missing columns: ${missing.join(', ')}.`);
  if (!rows.length) importError('CSV_EMPTY', 'Supply at least one WooCommerce product.');

  const valueAt = (cells: string[], header: string) => sourceText(cells[columns.get(header) ?? -1] ?? '');
  const ids = new Map<string, number>(), skus = new Map<string, number>();
  const products = rows.map(({ cells, row }) => {
    const id = valueAt(cells, 'ID'), sku = valueAt(cells, 'SKU');
    if (cells.length === headers.length) {
      if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
      if (sku) {
        const key = sku.toLowerCase();
        skus.set(key, (skus.get(key) ?? 0) + 1);
      }
    }
    return { cells, row, id, sku };
  });

  const artifact = 'woocommerce-products.csv', hash = sha256(bytes);
  const omitted = new Map<string, number>();
  const transformed = new Map<string, number>();
  const count = (counts: Map<string, number>, header: string) => counts.set(header, (counts.get(header) ?? 0) + 1);
  const records: SourceBundle['records'] = products.map(({ cells, row, id, sku }) => {
    const source = { namespace, artifactHash: hash, location: { artifact, row } };
    const reject = (rejection: string) => {
      const payload = { rejection };
      return { ...source, kind: 'woocommerce-product-rejected', sourceId: `csv-row-${row}`, payload, payloadHash: sha256(canonicalJson(payload)) };
    };
    if (cells.length !== headers.length) return reject(`Expected ${headers.length} columns, found ${cells.length}.`);
    if (!/^[1-9]\d{0,19}$/.test(id)) return reject('WooCommerce ID must be a positive product ID.');
    if ((ids.get(id) ?? 0) > 1) return reject('Duplicate WooCommerce ID. Keep one row for this source product.');
    if ((skus.get(sku.toLowerCase()) ?? 0) > 1) return reject('Duplicate WooCommerce SKU. Give each exported product a unique SKU.');
    const type = valueAt(cells, 'Type');
    if (type !== 'simple') return reject(`WooCommerce Type "${type || '(blank)'}" is unsupported. Import physical simple products only.`);
    if (!sku) return reject('SKU is required. Assign the matching Pier SKU before exporting again.');
    try {
      const full = plainDescription(valueAt(cells, 'Description'));
      const descriptionColumn = full ? 'Description' : 'Short description';
      const originalDescription = valueAt(cells, descriptionColumn);
      const payload = validateProductValue({
        sku,
        name: valueAt(cells, 'Name'),
        description: full || plainDescription(originalDescription),
        unitCents: productPriceCents(valueAt(cells, 'Regular price'), 'Regular price'),
        active: false,
      });
      if (payload.description !== originalDescription) count(transformed, descriptionColumn);
      for (const [index, header] of headers.entries()) {
        if (cells[index].trim() && (!mappedColumns.has(header) ||
            ((header === 'Description' || header === 'Short description') && header !== descriptionColumn))) count(omitted, header);
      }
      return { ...source, kind: 'woocommerce-product', sourceId: id, payload, payloadHash: sha256(canonicalJson(payload)) };
    } catch (error) {
      if (!isProductCSVValueError(error)) throw error;
      return reject(error.message);
    }
  });
  return {
    records,
    diagnostics: [
      {
        severity: 'warning', code: 'IMPORT_WOOCOMMERCE_LISTINGS',
        message: `WooCommerce simple products stage as unpublished drafts at their regular prices. Confirm the source uses ${currencyCode} and the SKUs match Pier. The report below lists populated columns that stay in the original CSV and descriptions converted to plain text.`,
      },
      ...[...omitted].map(([field, rows]) => ({
        severity: 'warning' as const, code: wooCommerceCoverageCode, field,
        message: `“${field || '(unnamed column)'}” stays in the original CSV (${rows} product rows).`,
      })),
      ...[...transformed].map(([field, rows]) => ({
        severity: 'warning' as const, code: wooCommerceCoverageCode, field,
        message: `${field} was converted to plain text (${rows} product rows). The original CSV retains the source formatting.`,
      })),
    ],
    artifacts: [{ name: artifact, sha256: hash, size: bytes.length, original: { status: 'available', base64: bytes.toString('base64') } }],
  };
}
