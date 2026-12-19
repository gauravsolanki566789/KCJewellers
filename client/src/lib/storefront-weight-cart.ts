import type { Item } from '@/lib/pricing'
import { parseProductStockQty } from '@/lib/live-stock'
import { isMakeToOrderOnlyProduct } from '@/lib/make-to-order-product'

export const STOREFRONT_MAX_PIECE_QTY = 99

export function isWeightOnlyStorefrontCart(opts: {
  customDomainHost: boolean
  hidePrices: boolean
}): boolean {
  return !!(opts.customDomainHost && opts.hidePrices)
}

export function storefrontInStockCap(
  item: Item | null | undefined,
  showLiveStock: boolean,
): number {
  if (!item) return STOREFRONT_MAX_PIECE_QTY
  const makeToOrderOnly = isMakeToOrderOnlyProduct(item, {
    catalogShowLiveStock: showLiveStock,
  })
  if (makeToOrderOnly) return 0
  if (!showLiveStock) return STOREFRONT_MAX_PIECE_QTY
  return Math.min(
    STOREFRONT_MAX_PIECE_QTY,
    Math.max(0, parseProductStockQty(item.quantity ?? item.pcs)),
  )
}

export function cartLinePieces(line: { qty?: number; makeOnOrderQty?: number }): number {
  return Math.max(0, Math.floor(Number(line.qty) || 0)) + Math.max(0, Math.floor(Number(line.makeOnOrderQty) || 0))
}
