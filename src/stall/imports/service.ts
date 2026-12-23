import {
  applyD1ImportBatches, canonicalJson, createD1ImportJob, planD1Import, readD1ImportJob,
  readD1ImportOriginals, readD1ImportUndoReport, resumeD1Import, sha256, undoD1Import,
  type ImportPlan, type Json,
} from '../../modules/import-kit/src/d1/index';
import { productImportContext, productImportPrincipal, authorizeProductImport } from './context';
import { Problem, type Actor, type Product, type ProductValue } from '../model';
import { checkListing, checkListingIdentity, handleOf } from '../listing-checks';
import { productImportDestination, productImportMappingVersion, productImportSource, supportedProductMappings, legacyProductMappingVersion } from './csv';
import { importError, stableId, validateProductValue, type ProductValue as ImportedProduct } from './validation';
import { productTargets, orderDependencySQL } from './targets';
import { nativeCatalogJob, nativeCatalogJobs, nativeJournalReceipt, undoNativeCatalog } from './native-journal';
import type { Bindings } from '../../auth.server';
import { catalogMapping, catalogContext } from './native-catalog';
import { stored } from '../../modules/import-kit/src/d1/jobs';
import { bigCommerceFile, bigCommerceMapping, bigCommerceSource } from './bigcommerce';
import { isSquarespaceProductCSV, squarespaceMapping, squarespaceProductSource } from './squarespace';
import { defaultNamespace, wooCommerceCoverageCode, wooCommerceMapping, wooCommerceProductFile, wooCommerceProductSource } from './woocommerce';

export type ProductImportInput = { csv: string; namespace?: string; fingerprint?: string; excludedRows?: number[] };

const productMappings: readonly string[] = [...supportedProductMappings, wooCommerceMapping, squarespaceMapping, bigCommerceMapping];
const journalMappings = [...productMappings, catalogMapping];
const journalMappingSlots = journalMappings.map(() => '?').join(',');

// Etsy's own listings download has one price and one count for all sizes, so nothing here can guess them.
const etsyListings = /^\uFEFF?"?TITLE"?,"?DESCRIPTION"?,"?PRICE"?,"?CURRENCY_CODE"?,/;

function mappingFor(csv: string) {
  if (etsyListings.test(csv)) importError('CSV_ETSY', 'This is Etsy\u2019s own file. It has one price and one count for all sizes of a piece, so it needs a step first. Ask your agent to follow \u201cComing from Etsy\u201d in the move-in guide, then upload the products.csv it makes.');
  if (bigCommerceFile(csv)) return bigCommerceMapping;
  if (isSquarespaceProductCSV(csv)) return squarespaceMapping;
  return wooCommerceProductFile(csv) ? wooCommerceMapping : productImportMappingVersion;
}

function readSource(input: ProductImportInput, mapping: string) {
  if (mapping === bigCommerceMapping) return bigCommerceSource(input.csv, input.namespace);
  if (mapping === squarespaceMapping) return squarespaceProductSource(input.csv, input.namespace);
  return mapping === wooCommerceMapping
    ? wooCommerceProductSource(input.csv, input.namespace)
    : productImportSource(input.csv, input.namespace, mapping);
}

function namespaceFor(source: ReturnType<typeof readSource>, mapping: string) {
  const name = source.records[0].namespace, hash = source.artifacts[0].sha256;
  return mapping === legacyProductMappingVersion ? `${name}:${hash}` : `${mapping}:${name}:${hash}`;
}

function findImport(db: D1Database, operationKey: string) {
  return db.prepare('SELECT id,namespace,mapping_version,fingerprint FROM ik_jobs WHERE destination=? AND principal_id=? AND operation_key=?')
    .bind(productImportDestination, productImportPrincipal, operationKey)
    .first<{ id: string; namespace: string; mapping_version: string; fingerprint: string }>();
}

// One WooCommerce job owns these exact source bytes within this namespace.
function sourceOperation(mapping: string, namespace: string) {
  if (mapping === wooCommerceMapping) return `stall-woocommerce-import:${namespace}`;
  if (mapping === squarespaceMapping) return `stall-product-import:${namespace}`;
  if (mapping === bigCommerceMapping) return `stall-product-import:bigcommerce:${sha256(namespace)}`;
}

/** A file staged before its variable products could move keeps its own job, so that job can still be resumed. */
export async function stagedWooCommerceFile(db: D1Database, { csv, namespace = defaultNamespace }: ProductImportInput) {
  return wooCommerceProductFile(csv) && !!await findImport(db, sourceOperation(wooCommerceMapping, `${wooCommerceMapping}:${namespace}:${sha256(csv)}`)!);
}

function rejectedRows(plan: ImportPlan) {
  return plan.entries.filter(entry => entry.rejection).map(entry => ({ row: entry.source.location.row!, sourceId: entry.source.sourceId, reason: entry.rejection! }));
}
function reviewedExclusions(input: ProductImportInput, plan: ImportPlan) {
  const expected = rejectedRows(plan).map(entry => entry.row).sort((a, b) => a - b);
  const selected = input.excludedRows ?? [];
  if (!Array.isArray(selected) || selected.some(row => !Number.isSafeInteger(row)) || canonicalJson([...selected].sort((a, b) => a - b)) !== canonicalJson(expected))
    importError('IMPORT_EXCLUSIONS', 'Explicitly exclude exactly the rejected CSV rows shown in this reviewed preview.');
  if (!plan.counts.mapped) importError('IMPORT_NO_ROWS', 'There are no valid product rows to apply. Correct the rejected rows and run a new dry run.');
  if (plan.diagnostics.some(diagnostic => diagnostic.severity === 'error' && diagnostic.code !== 'REJECTED'))
    importError('IMPORT_DIAGNOSTICS', 'Resolve all blocking dry-run errors before applying.');
}

async function wooCommerceListingConflict(db: D1Database, product: ImportedProduct, prior: ProductValue | undefined,
  products: Product[], repeatedHandle: boolean) {
  if (prior?.active) return 'This SKU is already published. Edit it in Products.';
  if (prior?.details || prior?.approval || prior?.draft?.details || prior?.draft?.active ||
      prior?.archived || prior?.draft?.archived || prior?.publishAt || prior?.draft?.publishAt)
    return 'This SKU has native product details, approval or publication settings. Edit it in Products to preserve them.';
  if (repeatedHandle) return 'Another WooCommerce SKU generates the same Stall product handle.';
  try { checkListingIdentity(product, products); }
  catch (error) {
    if (error instanceof Problem && ['LISTING_SKU', 'LISTING_HANDLE'].includes(error.code)) return error.message;
    throw error;
  }
  const dependency = await db.prepare(`SELECT 1 AS found WHERE ${orderDependencySQL}`).bind(product.sku).first();
  if (dependency) return 'An order refers to this SKU. Preserve its catalog reference.';
}

async function squarespaceListingConflict(db: D1Database, product: ImportedProduct, prior: ProductValue | undefined, products: Product[]) {
  if (prior && prior.active !== false) return 'Unpublish this product through the native workflow before importing it.';
  if (prior?.draft || prior?.archived || prior?.publishAt || prior?.approval)
    return 'This SKU has work prepared or approved in Stall. Review it in Products before replacing it.';
  if (prior?.details)
    return 'This SKU has native product details that this CSV cannot carry. Edit it in Products to preserve those details.';
  if (await db.prepare(`SELECT 1 AS found WHERE ${orderDependencySQL}`).bind(product.sku).first())
    return 'An order refers to this SKU. Preserve its catalog reference.';
  try {
    await checkListing(db, product, products);
    products.push({ id: product.sku, revision: 'reviewed', value: product });
  } catch (error) {
    if (!(error instanceof Problem) || !['LISTING_SKU', 'LISTING_HANDLE'].includes(error.code)) throw error;
    return error.message;
  }
}

async function preparePlan(db: D1Database, source: ReturnType<typeof readSource>, context: ReturnType<typeof productImportContext>) {
  let installationScope: string | undefined;
  if (context.mappingVersion === wooCommerceMapping) {
    const installation = await db.prepare('SELECT claim_id FROM oa_bootstrap WHERE singleton=1').first<{ claim_id: string }>();
    if (!installation) importError('FORBIDDEN', 'Finish setting up this shop before importing products.');
    // Bind new reviews to this installation even when both shops have empty catalogs.
    installationScope = sha256(canonicalJson(['stall-woocommerce-review', installation.claim_id]));
  }
  const native = await context.storage.targets.list(db, context.destination);
  const existing = new Map(native.map(row => [row.targetId, row]));
  const squarespace = context.mappingVersion === squarespaceMapping;
  const products = installationScope || squarespace ? native.map(row => ({ id: row.targetId, value: row.value as unknown as ProductValue, revision: row.revision })) : [];
  const handles = new Map<string, number>();
  if (installationScope) for (const record of source.records) {
    if (record.kind !== 'woocommerce-product') continue;
    const handle = handleOf(record.payload as ImportedProduct);
    handles.set(handle, (handles.get(handle) ?? 0) + 1);
  }
  const replacesDetails = source.diagnostics.some(diagnostic => diagnostic.code === 'IMPORT_DETAILS_REPLACEMENT');
  for (const record of source.records) {
    record.namespace = context.namespace;
    if (record.kind.endsWith('-rejected')) continue;
    const product = validateProductValue(record.payload, true);
    const previous = existing.get(product.sku);
    const priorValue = previous?.value as unknown as ProductValue | undefined;
    if (installationScope) {
      const rejection = await wooCommerceListingConflict(db, product, priorValue, products, (handles.get(handleOf(product)) ?? 0) > 1);
      if (rejection) {
        record.kind = 'woocommerce-product-rejected';
        record.payload = { rejection, installationScope };
        record.payloadHash = sha256(canonicalJson(record.payload));
        continue;
      }
    } else if (squarespace) {
      const rejection = await squarespaceListingConflict(db, product, priorValue, products);
      if (rejection) {
        record.kind = 'squarespace-product-rejected';
        record.payload = { rejection: `${record.sourceId}: ${rejection}` };
        record.payloadHash = sha256(canonicalJson(record.payload));
        continue;
      }
    } else {
      if (previous && priorValue?.active !== false)
        importError('IMPORT_PUBLISHED_PRODUCT', 'Unpublish this product through the native workflow before importing it.');
      if ((priorValue?.details || priorValue?.draft?.details) && !replacesDetails)
        importError('IMPORT_PRODUCT_DETAILS', 'This SKU has native product details that this CSV cannot carry. Edit it in Products to preserve those details.');
      const dependency = await db.prepare(`SELECT 1 AS found WHERE ${orderDependencySQL}`).bind(product.sku).first();
      if (dependency) importError('IMPORT_ORDER_DEPENDENCY', 'An order refers to this SKU. Preserve its catalog reference.');
    }
    // Bind the complete before-image into the reviewed fingerprint, including
    // edits whose writer failed to change revision. The kit fences it on apply.
    record.payload = { product, previous: (previous ?? null) as unknown as Json, ...(installationScope ? { installationScope } : {}) };
    record.payloadHash = sha256(canonicalJson(record.payload));
  }
  return planD1Import(source, {
    version: context.mappingVersion,
    map(record) {
      if (record.kind.endsWith('-rejected')) return { effects: [], rejection: (record.payload as { rejection: string }).rejection };
      const payload = record.payload as { product: { sku: string }; previous: { revision: string } | null };
      return { effects: [{ targetKind: 'product', targetId: payload.product.sku, value: payload.product,
        ...(payload.previous ? { expectedRevision: payload.previous.revision } : {}) }] };
    },
  }, context);
}

export async function dryRunProductImport(db: D1Database, actor: Actor, input: ProductImportInput) {
  await authorizeProductImport(db, actor);
  const mapping = mappingFor(input.csv);
  const source = readSource(input, mapping);
  const namespace = namespaceFor(source, mapping);
  const context = productImportContext(db, actor, namespace, false, mapping);
  const operationKey = sourceOperation(mapping, namespace);
  const prior = operationKey ? await findImport(db, operationKey) : null;
  const retained = prior ? await stored(prior.id, context) : null;
  const plan = retained?.plan ?? await preparePlan(db, source, context);
  if (retained) await authorizeProductImport(db, actor);
  if (retained && mapping === bigCommerceMapping) {
    return { plan, fingerprint: plan.fingerprint, counts: plan.counts, diagnostics: [
      ...plan.diagnostics,
      { severity: 'warning' as const, code: 'IMPORT_REPLAY', message: 'This file and namespace already have a journal entry. Applying reopens that entry using its original review.' },
    ] };
  }
  return { plan, fingerprint: plan.fingerprint, counts: plan.counts, diagnostics: plan.diagnostics, ...(retained ? { existingJob: retained.job } : {}) };
}

export async function applyProductImport(db: D1Database, actor: Actor, input: ProductImportInput & { fingerprint: string }) {
  await authorizeProductImport(db, actor, true);
  if (typeof input.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(input.fingerprint)) importError('IMPORT_APPROVAL', 'Supply the exact fingerprint approved after dry-run.');
  const reviewOperation = `stall-product-import:${input.fingerprint}`;
  const priorReview = await findImport(db, reviewOperation);
  const mapping = priorReview?.mapping_version ?? mappingFor(input.csv);
  if (!productMappings.includes(mapping)) importError('IMPORT_MAPPING', 'This import mapping is not supported.');
  const source = readSource(input, mapping);
  const namespace = namespaceFor(source, mapping);
  const sourceKey = sourceOperation(mapping, namespace);
  const operationKey = sourceKey ?? reviewOperation;
  const prior = sourceKey ? await findImport(db, sourceKey) : priorReview;
  if (prior && (prior.namespace !== namespace || prior.fingerprint !== input.fingerprint)) importError('IMPORT_REVIEW_CHANGED', 'Resume with the exact retained source, namespace and fingerprint.');
  const context = productImportContext(db, actor, namespace, false, mapping);
  context.reviewedFingerprint = input.fingerprint;
  context.operationKey = operationKey;
  if (prior) {
    const retained = await stored(prior.id, context, 'apply');
    reviewedExclusions(input, retained.plan);
    context.storage.targets = productTargets(false, { plan: retained.plan, jobId: prior.id });
    return resumeD1Import(prior.id, context);
  }
  const plan = await preparePlan(db, source, context);
  if (plan.fingerprint !== input.fingerprint) importError('IMPORT_REVIEW_CHANGED', 'The source or product state changed. Dry-run and approve the new fingerprint.');
  reviewedExclusions(input, plan);
  // Recheck the reviewed before-images immediately before creating custody.
  // Batch publication additionally fences each complete native snapshot.
  const job = await createD1ImportJob(plan, context);
  context.storage.targets = productTargets(false, { plan, jobId: job.id });
  return applyD1ImportBatches(job.id, context);
}

async function jobContext(db: D1Database, actor: Actor, id: string, reversing = false) {
  await authorizeProductImport(db, actor, reversing);
  stableId(id, 'jobId');
  const row = await db.prepare(`SELECT namespace,mapping_version FROM ik_jobs WHERE id=? AND destination=? AND mapping_version IN (${journalMappingSlots}) AND principal_id=?`)
    .bind(id, productImportDestination, ...journalMappings, productImportPrincipal).first<{ namespace: string; mapping_version: string }>();
  if (!row) importError('IMPORT_JOB_NOT_FOUND', 'Import journal was not found or has been retired.');
  return row.mapping_version === catalogMapping ? catalogContext(db, actor, row.namespace, reversing) : productImportContext(db, actor, row.namespace, reversing, row.mapping_version);
}

export async function listProductImports(db: D1Database, actor: Actor, limit = 50) {
  await authorizeProductImport(db, actor);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) importError('IMPORT_LIMIT', 'Journal limit must be from 1 through 100.');
  const rows = await db.prepare(`SELECT id,namespace,mapping_version FROM ik_jobs WHERE destination=? AND mapping_version IN (${journalMappingSlots}) AND principal_id=? ORDER BY rowid DESC LIMIT ?`)
    .bind(productImportDestination, ...journalMappings, productImportPrincipal, limit).all<{ id: string; namespace: string; mapping_version: string }>();
  const jobs = await nativeCatalogJobs(db, limit);
  for (const row of rows.results) jobs.push(await readD1ImportJob(row.id, row.mapping_version === catalogMapping ? catalogContext(db, actor, row.namespace) : productImportContext(db, actor, row.namespace, false, row.mapping_version)));
  await authorizeProductImport(db, actor);
  return jobs.slice(0, limit);
}

export async function getProductImport(db: D1Database, actor: Actor, id: string) {
  await authorizeProductImport(db, actor);
  const native = await nativeCatalogJob(db, id);
  if (native) { await authorizeProductImport(db, actor); return nativeJournalReceipt(native); }
  const context = await jobContext(db, actor, id);
  const job = await readD1ImportJob(id, context);
  const originals = await readD1ImportOriginals(id, context);
  const undoReport = await readD1ImportUndoReport(id, context, { limit: 200 });
  const retained = await stored(id, context);
  await authorizeProductImport(db, actor);
  return { job, originals, undoReport, rejectedRows: rejectedRows(retained.plan),
    ...(context.mappingVersion === wooCommerceMapping ? {
      job: undoReport.job,
      sourceCoverage: retained.plan.diagnostics.filter(item => item.code === wooCommerceCoverageCode),
      rows: retained.plan.entries.map((entry, index) => {
        const effect = entry.effects[0];
        const disposition = undoReport.dispositions.find(item => item.targetId === effect?.targetId);
        return {
          row: entry.source.location.row,
          sourceId: entry.source.sourceId,
          outcome: entry.erased ? 'erased' : entry.rejection ? 'excluded' : disposition?.disposition ??
            (index < undoReport.job.checkpoint ? 'applied' : 'pending'),
          ...(effect ? { sku: effect.targetId, reviewedValue: effect.value } : {}),
          ...(entry.rejection ? { reason: entry.rejection } : {}),
        };
      }),
    } : {}),
    ...(context.mappingVersion === squarespaceMapping ? {
      sourceWarnings: retained.plan.source.diagnostics.filter(diagnostic => diagnostic.code.startsWith('IMPORT_SQUARESPACE_')),
    } : {}) };
}

export async function undoProductImport(db: D1Database, actor: Actor, id: string) {
  await authorizeProductImport(db, actor, true);
  const native = await nativeCatalogJob(db, id);
  if (native) return undoNativeCatalog({ DB: db } as Bindings, actor, native);
  const context = await jobContext(db, actor, id, true);
  const dependency = await db.prepare(`SELECT 1 AS found FROM ik_provenance p WHERE p.job_id=? AND p.target_kind='product' AND p.reversed=0 AND EXISTS(SELECT 1 FROM st_orders o,json_each(o.value_json,'$.lines') l WHERE json_extract(l.value,'$.sku')=p.target_id) LIMIT 1`)
    .bind(id).first();
  if (dependency && context.mappingVersion === legacyProductMappingVersion) importError('IMPORT_ORDER_DEPENDENCY', 'An order refers to an imported SKU. Preserve that catalog reference and order history.');
  return undoD1Import(id, context);
}

export type { ImportPlan };
