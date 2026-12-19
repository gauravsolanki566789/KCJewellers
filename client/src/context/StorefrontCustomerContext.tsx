'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import SharedCatalogSignInModal, {
  type SharedCatalogCustomerIdentity,
} from '@/components/shared-catalog/SharedCatalogSignInModal'
import { useAuth } from '@/hooks/useAuth'
import { useResellerBranding } from '@/context/ResellerBrandingContext'
import { isStorefrontWebsiteCart } from '@/lib/storefront-weight-cart'
import { normalizeStoredMobile } from '@/lib/international-mobile'
import { invalidateAuthCache } from '@/hooks/useAuth'

const STORAGE_KEY = 'kc_storefront_customer'

type StorefrontCustomerContextValue = {
  enabled: boolean
  customer: SharedCatalogCustomerIdentity | null
  requireCustomer: (after?: () => void) => boolean
  setCustomer: (identity: SharedCatalogCustomerIdentity | null) => void
}

const Ctx = createContext<StorefrontCustomerContextValue>({
  enabled: false,
  customer: null,
  requireCustomer: () => true,
  setCustomer: () => {},
})

function readStoredCustomer(): SharedCatalogCustomerIdentity | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as SharedCatalogCustomerIdentity
    const mobile = normalizeStoredMobile(parsed?.mobile)
    const userId = Number(parsed?.userId)
    if (mobile.length >= 8 && Number.isFinite(userId) && userId > 0) {
      return {
        userId,
        mobile,
        name: parsed.name || `Customer ${mobile.slice(-4)}`,
      }
    }
  } catch {
    /* ignore */
  }
  return null
}

export function StorefrontCustomerProvider({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const { customDomainHost, storefrontWebsiteEnabled, sharedCatalogOtpEnabled } =
    useResellerBranding()
  const enabled = isStorefrontWebsiteCart({
    customDomainHost,
    storefrontWebsiteEnabled,
  })
  const [customer, setCustomerState] = useState<SharedCatalogCustomerIdentity | null>(null)
  const [signInOpen, setSignInOpen] = useState(false)
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null)

  const persist = useCallback((identity: SharedCatalogCustomerIdentity | null) => {
    setCustomerState(identity)
    if (typeof window === 'undefined') return
    try {
      if (!identity) sessionStorage.removeItem(STORAGE_KEY)
      else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(identity))
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    const stored = readStoredCustomer()
    if (stored) setCustomerState(stored)
  }, [enabled])

  useEffect(() => {
    if (!enabled || !auth.hasChecked || !auth.isAuthenticated) return
    const u = auth.user as Record<string, unknown> | undefined
    const mobile = normalizeStoredMobile(String(u?.mobile_number ?? ''))
    const userId = Number(u?.id)
    if (mobile.length < 8 || !Number.isFinite(userId) || userId <= 0) return
    persist({
      userId,
      mobile,
      name: String(u?.name ?? `Customer ${mobile.slice(-4)}`),
    })
  }, [enabled, auth.hasChecked, auth.isAuthenticated, auth.user, persist])

  const requireCustomer = useCallback(
    (after?: () => void) => {
      if (!enabled) {
        after?.()
        return true
      }
      if (customer) {
        after?.()
        return true
      }
      if (after) setPendingAction(() => after)
      setSignInOpen(true)
      return false
    },
    [enabled, customer],
  )

  const onVerified = useCallback(
    (identity: SharedCatalogCustomerIdentity) => {
      persist(identity)
      invalidateAuthCache()
      const next = pendingAction
      setPendingAction(null)
      next?.()
    },
    [persist, pendingAction],
  )

  const value = useMemo(
    () => ({
      enabled,
      customer,
      requireCustomer,
      setCustomer: persist,
    }),
    [enabled, customer, requireCustomer, persist],
  )

  return (
    <Ctx.Provider value={value}>
      {children}
      {enabled ? (
        <SharedCatalogSignInModal
          open={signInOpen}
          onOpenChange={(open) => {
            setSignInOpen(open)
            if (!open) setPendingAction(null)
          }}
          onVerified={onVerified}
          otpEnabled={sharedCatalogOtpEnabled}
          storefront
          title="Enter your phone number to add to cart"
          continueLabel="Add to cart"
        />
      ) : null}
    </Ctx.Provider>
  )
}

export function useStorefrontCustomer() {
  return useContext(Ctx)
}
