export type LocalStockBalance = { productSku: string; sku: string; onHand: number; committed: number; held: number; available: number; revision: string }
export type LocalStockMovement = { sku: string; before: number; after: number; reason: string; at: string }
export const stockReasons = ['received', 'correction', 'damaged', 'cycle count'] as const
export const stockLocation = 'Main stockroom'
