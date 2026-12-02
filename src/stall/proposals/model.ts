import type { ProductValue, Approval } from '../model'
export type Source = { id: string; label: string; value: string; kind: string }
export type Change = { id: string; field: 'name' | 'description' | 'alt' | 'attribute' | 'seoTitle' | 'seoDescription' | 'collection' | 'channel'; target?: string; value: string; citations: string[] }
export type FeedItem = { id: string; item_group_id: string; title: string; description: string; price: string; link: string; image_link?: string; attributes?: Record<string, string>; availability?: 'in_stock' | 'out_of_stock'; inventoryEvidence?: { source: 'Pier'; observedAt: string; available: string } }
export type Feed = { channel: 'google_product'; connected: false; valid: boolean; errors: string[]; warnings: string[]; items: FeedItem[] }
export type GoogleShoppingFeed = { included: (FeedItem & Required<Pick<FeedItem, 'image_link' | 'availability'>>)[]; excluded: { productSku: string; sku: string; reasons: string[] }[]; observedAt: string | null; stockUnavailable: boolean }
export type Proposal = { id: string; revision: string; sku: string; sourceRevision: string; sourceDigest: string; sources: Source[]; changes: Change[]; questions: string[]; unsupported: string[]; preparedBy: string; createdAt: string; status: 'draft' | 'published' | 'restored'; selected?: string[]; approval?: Approval; feed?: Feed }
export type ProposalBundle = { sku: string; revision: string; sources: Source[]; questions: string[]; proposals: Proposal[] }
export type Preview = { product: Omit<ProductValue, 'draft'>; collections: string[]; feed: Feed }
