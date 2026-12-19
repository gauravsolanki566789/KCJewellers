'use client'
import '@/lib/axios'
import axios from '@/lib/axios'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { subscribeLiveRates } from '@/lib/socket'
import { calculateBreakdown, type Item } from '@/lib/pricing'
import { getProductBoxCharges } from '@/lib/product-box-pricing'
import { CART_LOCAL_STORAGE_KEY } from '@/lib/routes'
import { ratesApiQueryForStorefront, shouldSubscribeGlobalLiveRates } from '@/lib/storefront-domain'
import { KC_RATES_UPDATED_EVENT } from '@/lib/reseller-rates-events'
import { cachedGet } from '@/lib/api-get-cache'
import { useCustomerTier } from '@/context/CustomerTierContext'
import { useResellerBranding } from '@/context/ResellerBrandingContext'
import { useCatalogPricingSettings } from '@/context/CatalogPricingSettingsContext'
import { withStorefrontCatalogMargin } from '@/lib/storefront-catalog-margin'
import {
  STOREFRONT_MAX_PIECE_QTY,
  cartLinePieces,
  isStorefrontWebsiteCart,
  storefrontInStockCap,
} from '@/lib/storefront-weight-cart'

/**
 * ProductLite extends Item to ensure all product fields are available in cart items.
 * This prevents type errors when accessing item_name, short_name, style_code, etc.
 */
type ProductLite = Item
type CartItem = {
  id: string
  item: ProductLite
  qty: number
  price: number
  breakdown: unknown
  makeOnOrderQty?: number
}

const CartCtx = createContext<{
  items: CartItem[]
  add: (p: ProductLite) => void
  /** Set line quantity in one update (B2B bulk order). */
  addWithQty: (p: ProductLite, qty: number) => void
  remove: (id: string) => void
  setQty: (id: string, qty: number) => void
  setMakeOnOrderQty: (id: string, qty: number) => void
  incrementQty: (id: string) => void
  decrementQty: (id: string) => void
  /** Clear all lines (e.g. after WhatsApp order handoff). */
  clearAll: () => void
  isCartOpen: boolean
  openCart: () => void
  closeCart: () => void
  lastAdded: ProductLite | null
  clearLastAdded: () => void
  ratesReady: boolean
  pieceCount: number
}>({
  items: [],
  add: () => {},
  addWithQty: () => {},
  remove: () => {},
  setQty: () => {},
  setMakeOnOrderQty: () => {},
  incrementQty: () => {},
  decrementQty: () => {},
  clearAll: () => {},
  isCartOpen: false,
  openCart: () => {},
  closeCart: () => {},
  lastAdded: null,
  clearLastAdded: () => {},
  ratesReady: false,
  pieceCount: 0,
})

function loadCartFromStorage(): CartItem[] {
  if (typeof window === 'undefined') return []
  const raw = localStorage.getItem(CART_LOCAL_STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map((ci: any) => {
      const id = String(ci?.id || '')
      const makeOnOrderQty = Math.max(0, Math.floor(Number(ci?.makeOnOrderQty || 0)))
      const qtyRaw = Math.floor(Number(ci?.qty || 0))
      const qty = makeOnOrderQty > 0 ? Math.max(0, qtyRaw) : Math.max(1, qtyRaw || 1)
      const price = Number(ci?.price || 0)
      const item: ProductLite = ci?.item ?? {}
      const breakdown: unknown = ci?.breakdown ?? {}
      return { id, qty, price, item, breakdown, makeOnOrderQty }
    }).filter((ci: CartItem) => ci.id && cartLinePieces(ci) > 0)
  } catch {
    return []
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const { wholesalePricing } = useCustomerTier()
  const {
    customDomainHost,
    storefrontMarginPct,
    hidePrices,
    showLiveStock,
    storefrontWebsiteEnabled,
  } = useResellerBranding()
  const { pricingOptions } = useCatalogPricingSettings()
  const storefrontWebsiteCart = isStorefrontWebsiteCart({
    customDomainHost,
    storefrontWebsiteEnabled,
  })
  const [isCartOpen, setIsCartOpen] = useState(false)
  const [lastAdded, setLastAdded] = useState<ProductLite | null>(null)
  const [items, setItems] = useState<CartItem[]>([])
  const [lastRates, setLastRates] = useState<unknown[]>([])
  const [ratesSource, setRatesSource] = useState<string | null>(null)
  const [ratesReady, setRatesReady] = useState(false)
  const [isHydrated, setIsHydrated] = useState(false)

  useEffect(() => {
    setItems(loadCartFromStorage())
    setIsHydrated(true)
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || !isHydrated) return
    localStorage.setItem(CART_LOCAL_STORAGE_KEY, JSON.stringify(items))
  }, [items, isHydrated])

  const breakdownForItem = useCallback(
    (item: ProductLite, rates: unknown) =>
      withStorefrontCatalogMargin(
        calculateBreakdown(item, rates, item.gst_rate, wholesalePricing, pricingOptions),
        customDomainHost,
        storefrontMarginPct,
      ),
    [wholesalePricing, pricingOptions, customDomainHost, storefrontMarginPct],
  )

  const applyRates = useCallback((rates: unknown[]) => {
    setLastRates(rates)
    setRatesReady(rates.length > 0)
    setItems(prev => prev.map(ci => {
      const b = breakdownForItem(ci.item, rates)
      const box = ci.item.include_box ? getProductBoxCharges(ci.item) : 0
      const lineTotal = b.total + box
      const delta = Math.abs(lineTotal - ci.price) / (ci.price || 1)
      if (delta > 0.02) return { ...ci, price: lineTotal, breakdown: b }
      return ci
    }))
  }, [breakdownForItem])

  const fetchDisplayRates = useCallback(() => {
    const ratesUrl = `/api/rates/display${ratesApiQueryForStorefront()}`
    cachedGet(ratesUrl, () => axios.get(ratesUrl))
      .then((res) => {
        const rates = res.data?.rates || []
        const source = res.data?.source != null ? String(res.data.source) : null
        setRatesSource(source)
        if (rates.length > 0) applyRates(rates)
      })
      .catch(() => {})
  }, [applyRates])

  useEffect(() => {
    fetchDisplayRates()
  }, [fetchDisplayRates])

  useEffect(() => {
    const onRatesUpdated = () => fetchDisplayRates()
    window.addEventListener(KC_RATES_UPDATED_EVENT, onRatesUpdated)
    return () => window.removeEventListener(KC_RATES_UPDATED_EVENT, onRatesUpdated)
  }, [fetchDisplayRates])

  useEffect(() => {
    if (!shouldSubscribeGlobalLiveRates(ratesSource)) return
    const off = subscribeLiveRates((p) => {
      const rates = p?.rates || []
      if (rates.length > 0) applyRates(rates)
    })
    return off
  }, [applyRates, ratesSource])

  useEffect(() => {
    setItems((prev) =>
      prev.map((ci) => {
        const b = breakdownForItem(ci.item, lastRates)
        const box = ci.item.include_box ? getProductBoxCharges(ci.item) : 0
        return { ...ci, price: b.total + box, breakdown: b }
      }),
    )
  }, [breakdownForItem, lastRates])

  const trackAdd = (p: ProductLite, qty?: number) => {
    axios.post('/api/analytics/track', {
      action_type: 'add_to_cart',
      target_id: p.barcode || p.sku || String(p.id || ''),
      metadata: { product_name: p.item_name || p.short_name || 'Product', ...(qty ? { qty } : {}) },
    }).catch(() => {})
  }

  const add = useCallback((p: ProductLite) => {
    const b = breakdownForItem(p, lastRates)
    const box = p.include_box ? getProductBoxCharges(p) : 0
    const cap = storefrontWebsiteCart ? storefrontInStockCap(p, showLiveStock) : STOREFRONT_MAX_PIECE_QTY
    const startQty = storefrontWebsiteCart && cap <= 0 ? 0 : 1
    const startMto = storefrontWebsiteCart && cap <= 0 ? 1 : 0
    const ci: CartItem = {
      id: String(p.barcode || p.id || ''),
      item: p,
      qty: startQty,
      price: b.total + box,
      breakdown: b,
      makeOnOrderQty: startMto,
    }
    setLastAdded(p)
    trackAdd(p)
    setItems(prev => {
      const exists = prev.find(x => x.id === ci.id)
      if (exists) {
        const freshB = breakdownForItem(exists.item, lastRates)
        const lineBox = exists.item.include_box ? getProductBoxCharges(exists.item) : 0
        if (!storefrontWebsiteCart) {
          return prev.map(x => x.id === ci.id ? {
            ...exists,
            qty: exists.qty + 1,
            price: freshB.total + lineBox,
            breakdown: freshB,
          } : x)
        }
        const liveCap = storefrontInStockCap(exists.item, showLiveStock)
        let qty = exists.qty
        let makeOnOrderQty = exists.makeOnOrderQty ?? 0
        if (liveCap <= 0) {
          makeOnOrderQty = Math.min(STOREFRONT_MAX_PIECE_QTY, makeOnOrderQty + 1)
        } else if (qty < liveCap) {
          qty += 1
        } else {
          makeOnOrderQty = Math.min(STOREFRONT_MAX_PIECE_QTY, makeOnOrderQty + 1)
        }
        return prev.map(x => x.id === ci.id ? {
          ...exists,
          qty,
          makeOnOrderQty,
          price: freshB.total + lineBox,
          breakdown: freshB,
        } : x)
      }
      return [...prev, ci]
    })
  }, [lastRates, breakdownForItem, storefrontWebsiteCart, showLiveStock])

  const addWithQty = useCallback((p: ProductLite, qty: number) => {
    const q = Math.max(1, Math.min(9999, Math.floor(Number(qty) || 1)))
    const id = String(p.barcode || p.id || '')
    if (!id) return
    const b = breakdownForItem(p, lastRates)
    const box = p.include_box ? getProductBoxCharges(p) : 0
    setLastAdded(p)
    trackAdd(p, q)
    setItems((prev) => {
      const exists = prev.find((x) => x.id === id)
      if (exists) {
        const freshB = breakdownForItem(exists.item, lastRates)
        const lineBox = exists.item.include_box ? getProductBoxCharges(exists.item) : 0
        return prev.map((x) =>
          x.id === id ? { ...x, qty: q, price: freshB.total + lineBox, breakdown: freshB } : x,
        )
      }
      return [...prev, { id, item: p, qty: q, price: b.total + box, breakdown: b }]
    })
  }, [lastRates, breakdownForItem])
  const remove = useCallback((id: string) => setItems(prev => prev.filter(x => x.id !== id)), [])
  const clearAll = useCallback(() => setItems([]), [])
  /** qty below 1 removes the line (minus at quantity 1 matches Remove). */
  const setQty = useCallback((id: string, qty: number) => {
    setItems((prev) => {
      const line = prev.find((x) => x.id === id)
      if (!line) return prev
      if (!storefrontWebsiteCart) {
        if (qty < 1) return prev.filter((x) => x.id !== id)
        return prev.map((x) => (x.id === id ? { ...x, qty } : x))
      }
      const cap = storefrontInStockCap(line.item, showLiveStock)
      const nextQty = cap <= 0 ? 0 : Math.max(0, Math.min(cap, Math.floor(qty)))
      const mto = line.makeOnOrderQty ?? 0
      if (nextQty < 1 && mto < 1) return prev.filter((x) => x.id !== id)
      return prev.map((x) => (x.id === id ? { ...x, qty: nextQty } : x))
    })
  }, [storefrontWebsiteCart, showLiveStock])
  const setMakeOnOrderQty = useCallback((id: string, qty: number) => {
    const q = Math.max(0, Math.min(STOREFRONT_MAX_PIECE_QTY, Math.floor(Number(qty) || 0)))
    setItems((prev) => {
      const line = prev.find((x) => x.id === id)
      if (!line) return prev
      if (q < 1 && (line.qty ?? 0) < 1) return prev.filter((x) => x.id !== id)
      return prev.map((x) => (x.id === id ? { ...x, makeOnOrderQty: q } : x))
    })
  }, [])
  const incrementQty = useCallback((id: string) => {
    setItems((prev) => {
      const line = prev.find((x) => x.id === id)
      if (!line) return prev
      if (!storefrontWebsiteCart) {
        return prev.map((x) => (x.id === id ? { ...x, qty: x.qty + 1 } : x))
      }
      const cap = storefrontInStockCap(line.item, showLiveStock)
      if (cap <= 0 || line.qty >= cap) {
        const mto = Math.min(STOREFRONT_MAX_PIECE_QTY, (line.makeOnOrderQty ?? 0) + 1)
        return prev.map((x) => (x.id === id ? { ...x, makeOnOrderQty: mto } : x))
      }
      return prev.map((x) => (x.id === id ? { ...x, qty: x.qty + 1 } : x))
    })
  }, [storefrontWebsiteCart, showLiveStock])
  const decrementQty = useCallback((id: string) => {
    setItems((prev) => {
      const line = prev.find((x) => x.id === id)
      if (!line) return prev
      const mto = line.makeOnOrderQty ?? 0
      if (storefrontWebsiteCart && mto > 0 && line.qty >= storefrontInStockCap(line.item, showLiveStock)) {
        const nextMto = mto - 1
        if (nextMto < 1 && line.qty < 1) return prev.filter((x) => x.id !== id)
        return prev.map((x) => (x.id === id ? { ...x, makeOnOrderQty: nextMto } : x))
      }
      if (line.qty <= 1) {
        if (mto > 0) return prev.map((x) => (x.id === id ? { ...x, qty: 0 } : x))
        return prev.filter((x) => x.id !== id)
      }
      return prev.map((x) => (x.id === id ? { ...x, qty: x.qty - 1 } : x))
    })
  }, [storefrontWebsiteCart, showLiveStock])
  const openCart = useCallback(() => setIsCartOpen(true), [])
  const closeCart = useCallback(() => setIsCartOpen(false), [])
  const clearLastAdded = useCallback(() => setLastAdded(null), [])
  const pieceCount = useMemo(() => items.reduce((sum, i) => sum + cartLinePieces(i), 0), [items])
  const value = useMemo(() => ({
    items, add, addWithQty, remove, setQty, setMakeOnOrderQty, incrementQty, decrementQty,
    clearAll, isCartOpen, openCart, closeCart, lastAdded, clearLastAdded, ratesReady, pieceCount,
  }), [items, add, addWithQty, remove, setQty, setMakeOnOrderQty, incrementQty, decrementQty, clearAll, isCartOpen, openCart, closeCart, lastAdded, clearLastAdded, ratesReady, pieceCount])
  return <CartCtx.Provider value={value}>{children}</CartCtx.Provider>
}

export function useCart() {
  return useContext(CartCtx)
}

export type { CartItem }
