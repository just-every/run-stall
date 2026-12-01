export type LocalStockBalance = { productSku: string; sku: string; onHand: number; committed: number; held: number; available: number; revision: string; nextHoldExpiresAt: number | null }
export type LocalStockMovement = { sku: string; before: number; after: number; reason: string; at: string }
export const stockReasons = ['received', 'correction', 'damaged', 'cycle count'] as const
export const stockLocation = 'Main stockroom'

export function availabilityLabel({ available, nextHoldExpiresAt }: { available: string; nextHoldExpiresAt?: number }) {
 if (Number(available) > 0) return `${available} available`
 if (nextHoldExpiresAt === undefined) return 'Sold out'
 const minutes = Math.ceil((nextHoldExpiresAt - Date.now() / 1000) / 60)
 return minutes > 0 ? `Held at checkout · check again in about ${minutes} minute${minutes === 1 ? '' : 's'}` : 'Refresh availability'
}
