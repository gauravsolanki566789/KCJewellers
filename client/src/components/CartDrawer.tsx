'use client'

import { useState, useEffect, useRef, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { CHECKOUT_PATH } from '@/lib/routes'
import { useCart } from '@/context/CartContext'
import { useAuth } from '@/hooks/useAuth'
import { useLoginModal } from '@/context/LoginModalContext'
import { useCustomerTier } from '@/context/CustomerTierContext'
import { useResellerBranding } from '@/context/ResellerBrandingContext'
import { useStorefrontCustomer } from '@/context/StorefrontCustomerContext'
import {
  cartLinePieces,
  isStorefrontWebsiteCart,
  storefrontInStockCap,
} from '@/lib/storefront-weight-cart'
import WeightOnlyQtyControls from '@/components/storefront/WeightOnlyQtyControls'
import { X } from 'lucide-react'
import {
  getCustomerDisplayWeightLabel,
  isFixedPriceCatalogItem,
} from '@/lib/pricing'
import { cn } from '@/lib/utils'
import { buildCartThumbSrcCandidates, resolveCartItemImageRaw } from '@/lib/catalog-cart-thumb'
import type { Item } from '@/lib/pricing'
import { productImageSurfaceClass, productImageWellClass } from '@/lib/product-image-theme'

type Breakdown = {
  metal?: number
  wholesale_retail_total?: number
  is_wholesale_price?: boolean
}

type CartDrawerProps = {
  isOpen: boolean
  onClose: () => void
}

function CartItemImage({ item, alt }: { item: Item; alt: string }) {
  const normalized = resolveCartItemImageRaw(item)
  const candidates = useMemo(
    () => buildCartThumbSrcCandidates(normalized, 192),
    [normalized],
  )
  const [srcIdx, setSrcIdx] = useState(0)
  useEffect(() => {
    setSrcIdx(0)
  }, [normalized])
  const thumbShell = `w-16 h-16 md:w-20 md:h-20 shrink-0 rounded-lg flex items-center justify-center ${productImageSurfaceClass}`
  if (!normalized || candidates.length === 0) {
    return (
      <div className={thumbShell}>
        <span className="text-xl font-bold text-slate-500">{alt.charAt(0)}</span>
      </div>
    )
  }
  const src = candidates[Math.min(srcIdx, candidates.length - 1)]!
  return (
    <div
      className={`w-16 h-16 md:w-20 md:h-20 shrink-0 rounded-lg overflow-hidden isolate ${productImageWellClass}`}
    >
      <img
        src={src}
        alt={alt}
        className={cn('w-full h-full object-contain')}
        loading="lazy"
        decoding="async"
        onError={() => {
          setSrcIdx((i) => (i + 1 < candidates.length ? i + 1 : i))
        }}
      />
    </div>
  )
}

export default function CartDrawer({ isOpen, onClose }: CartDrawerProps) {
  const router = useRouter()
  const { items, remove, setQty, setMakeOnOrderQty, ratesReady } = useCart()
  const auth = useAuth()
  const { hasWholesaleAccess } = useCustomerTier()
  const { open: openLoginModal } = useLoginModal()
  const { customDomainHost, hidePrices, showLiveStock, storefrontWebsiteEnabled } =
    useResellerBranding()
  const storefrontCustomer = useStorefrontCustomer()
  const storefrontWebsiteCart = isStorefrontWebsiteCart({
    customDomainHost,
    storefrontWebsiteEnabled,
  })

  const hasMetalItems = items.some((ci) => !isFixedPriceCatalogItem(ci.item))
  const canProceed = !hasMetalItems || ratesReady
  const hasZeroMetalCost = hasMetalItems && items.some((ci) => {
    if (isFixedPriceCatalogItem(ci.item)) return false
    const b = (ci.breakdown || {}) as Breakdown
    return (b.metal || 0) <= 0
  })
  const checkoutDisabled = !canProceed || hasZeroMetalCost

  const handleCheckout = () => {
    if (storefrontWebsiteCart) {
      if (items.length === 0) return
      const go = () => {
        onClose()
        router.push('/checkout')
      }
      if (!storefrontCustomer.customer) {
        onClose()
        storefrontCustomer.requireCustomer(go)
        return
      }
      go()
      return
    }
    if (checkoutDisabled) return
    if (!auth.isAuthenticated) {
      onClose()
      openLoginModal(CHECKOUT_PATH)
      return
    }
    onClose()
    router.push('/checkout')
  }

  const grandTotal = items.reduce((sum, i) => sum + i.price * i.qty, 0)
  const scrollContainerRef = useRef<HTMLDivElement>(null)

  return (
    <>
      <div
        className={`fixed inset-0 z-40 bg-black/50 backdrop-blur-sm transition-opacity duration-300 md:bg-transparent ${
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        className={`fixed inset-y-0 right-0 z-50 w-full sm:max-w-md md:w-96 bg-slate-900 border-l border-slate-800 transform transition-transform duration-300 shadow-2xl flex flex-col ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between p-4 border-b border-slate-800 safe-area-pt">
          <h2 className="text-lg font-semibold text-slate-100">{storefrontWebsiteCart ? 'Your order items' : 'Your Cart'}</h2>
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
            aria-label="Close cart"
          >
            <X className="size-5" />
          </button>
        </div>

        <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-4">
          {storefrontWebsiteCart ? (
            <p className="text-slate-500 text-xs mb-4">
              Add pieces up to live stock, then make on order if you need more.
            </p>
          ) : (
          <p className="text-slate-500 text-xs mb-4">
            Have a promo code? Apply it at checkout.
          </p>
          )}
          {items.length === 0 ? (
            <div className="py-12 text-center text-slate-300">No items in cart</div>
          ) : (
            <div className="space-y-3">
              {items.map((ci) => {
                const b = (ci.breakdown || {}) as Breakdown
                const lineTotal = ci.price * ci.qty
                const retailLine =
                  b.wholesale_retail_total != null
                    ? b.wholesale_retail_total * ci.qty
                    : null
                const showCartWholesale =
                  hasWholesaleAccess &&
                  b.is_wholesale_price &&
                  retailLine != null &&
                  retailLine > lineTotal + 0.5
                const displayName = ci.item.item_name || ci.item.short_name || 'Item'
                const weightLabel = getCustomerDisplayWeightLabel(ci.item)
                return (
                  <div
                    key={ci.id}
                    data-cart-item-id={ci.id}
                    className="rounded-lg border border-white/10 bg-slate-800/30 overflow-hidden p-4"
                  >
                    <div className="flex gap-3 sm:gap-4">
                      <CartItemImage item={ci.item} alt={displayName} />
                      <div className="flex-1 min-w-0 flex flex-col gap-3">
                        <div>
                          <div className="font-semibold text-slate-100 truncate">
                            {displayName}
                          </div>
                          {weightLabel ? (
                            <div className="text-sm text-slate-400 mt-0.5">
                              Weight: {weightLabel}
                            </div>
                          ) : null}
                          {storefrontWebsiteCart ? (
                            <div className="text-sm font-medium mt-0.5 text-[var(--color-jewelry-black,#1a1814)]">
                              {cartLinePieces(ci)} pc
                              {(ci.makeOnOrderQty ?? 0) > 0 ? ` · ${ci.makeOnOrderQty} make on order` : ''}
                            </div>
                          ) : (
                          <div
                            className={`text-sm font-medium mt-0.5 ${
                              showCartWholesale ? 'text-emerald-400' : 'text-amber-400'
                            }`}
                          >
                            {ratesReady || isFixedPriceCatalogItem(ci.item) ? (
                              <>
                                {showCartWholesale && (
                                  <span className="line-through text-slate-500 mr-2 text-xs tabular-nums">
                                    ₹{Math.round(retailLine!).toLocaleString('en-IN')}
                                  </span>
                                )}
                                {showCartWholesale && (
                                  <span className="mr-1.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-400">
                                    Wholesale
                                  </span>
                                )}
                                ₹{Math.round(lineTotal).toLocaleString('en-IN')}
                                <span className="text-slate-300 font-normal ml-1">
                                  (₹{Math.round(ci.price)} × {ci.qty})
                                </span>
                              </>
                            ) : (
                              <span className="inline-block w-20 h-4 bg-slate-600/50 rounded animate-pulse" aria-hidden="true" />
                            )}
                          </div>
                          )}
                        </div>
                        {storefrontWebsiteCart ? (
                          <div className="space-y-2">
                            <WeightOnlyQtyControls
                              qty={ci.qty}
                              makeOnOrderQty={ci.makeOnOrderQty ?? 0}
                              inStockCap={storefrontInStockCap(ci.item, showLiveStock)}
                              showLiveStock={showLiveStock}
                              onQty={(q) => setQty(ci.id, q)}
                              onMakeOnOrder={(q) => setMakeOnOrderQty(ci.id, q)}
                            />
                            <button
                              className="px-3 py-1.5 rounded-lg bg-red-500/20 text-red-500 hover:bg-red-500/30 text-sm"
                              onClick={() => remove(ci.id)}
                            >
                              Remove
                            </button>
                          </div>
                        ) : (
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            className="w-8 h-8 rounded-lg bg-slate-700 hover:bg-slate-600 flex items-center justify-center shrink-0 text-slate-100"
                            onClick={() => setQty(ci.id, ci.qty - 1)}
                            aria-label={ci.qty <= 1 ? 'Remove from cart' : 'Decrease quantity'}
                          >
                            −
                          </button>
                          <span className="w-8 text-center font-medium tabular-nums text-slate-100">{ci.qty}</span>
                          <button
                            className="w-8 h-8 rounded-lg bg-slate-700 hover:bg-slate-600 flex items-center justify-center shrink-0 text-slate-100"
                            onClick={() => setQty(ci.id, ci.qty + 1)}
                          >
                            +
                          </button>
                          <button
                            className="px-3 py-1.5 rounded-lg bg-red-500/20 text-red-400 hover:bg-red-500/30 text-sm ml-auto"
                            onClick={() => remove(ci.id)}
                          >
                            Remove
                          </button>
                        </div>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {items.length > 0 && (
          <div className="p-4 border-t border-slate-800 space-y-3 safe-area-pb">
            {storefrontWebsiteCart ? (
              <div className="flex justify-between gap-4 text-lg font-semibold text-[var(--color-jewelry-black,#1a1814)]">
                <span>Total pieces</span>
                <span className="tabular-nums">{items.reduce((sum, i) => sum + cartLinePieces(i), 0)}</span>
              </div>
            ) : (
            <div className="flex justify-between gap-4 text-lg font-semibold text-slate-100">
              <span>Grand Total</span>
              <span className="text-amber-400 tabular-nums">
                {checkoutDisabled && hasMetalItems ? (
                  <span className="inline-block w-16 h-5 bg-slate-600/50 rounded animate-pulse" aria-hidden="true" />
                ) : (
                  `₹${Math.round(grandTotal).toLocaleString('en-IN')}`
                )}
              </span>
            </div>
            )}
            <button
              onClick={handleCheckout}
              disabled={!storefrontWebsiteCart && checkoutDisabled}
              className="w-full min-h-[48px] py-3.5 md:py-3 gold-bg text-white font-semibold rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50 active:opacity-95"
            >
              {storefrontWebsiteCart
                ? 'Confirm order'
                : checkoutDisabled && hasMetalItems
                ? 'Loading prices…'
                : auth.isAuthenticated
                  ? 'Proceed to Checkout'
                  : 'Sign In to Checkout'}
            </button>
          </div>
        )}
      </aside>
    </>
  )
}
