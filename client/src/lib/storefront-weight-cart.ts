import type { Item } from '@/lib/pricing'
import { parseProductStockQty } from '@/lib/live-stock'
import { isMakeToOrderOnlyProduct } from '@/lib/make-to-order-product'

export const STOREFRONT_MAX_PIECE_QTY = 99

/** Reseller vanity site with website + catalogue cart / inquiry checkout. */
export function isStorefrontWebsiteCart(opts: {
  customDomainHost: boolean
  storefrontWebsiteEnabled: boolean
}): boolean {
  return !!(opts.customDomainHost && opts.storefrontWebsiteEnabled)
}

/** Weight-only inquiry (no ₹ on lines) — reseller hide-prices flag. */
export function isWeightOnlyStorefrontCart(opts: {
  customDomainHost: boolean
  hidePrices: boolean
  storefrontWebsiteEnabled?: boolean
}): boolean {
  const websiteOn =
    opts.storefrontWebsiteEnabled !== undefined
      ? opts.storefrontWebsiteEnabled
      : opts.customDomainHost
  return !!(opts.customDomainHost && websiteOn && opts.hidePrices)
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
