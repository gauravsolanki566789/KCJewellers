'use client'

import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { useCustomerTier } from '@/context/CustomerTierContext'
import { CUSTOMER_TIER, type WholesaleUserFields } from '@/lib/customer-tier'
import type { PublicResellerBranding } from '@/lib/reseller-branding-server'
import type { ResellerModuleAccess } from '@/lib/reseller-subscription'

type UserBranding = {
  business_name?: string | null
  logo_url?: string | null
  mobile_number?: string | null
}

export type EffectiveResellerBranding = {
  businessName: string
  logoUrl: string | null
  active: boolean
  /** True when Host is a reseller vanity domain (middleware `x-custom-domain`). */
  customDomainHost: boolean
  /** 10-digit local mobile for storefront WhatsApp orders (custom domain). */
  contactPhoneDigits: string | null
  /** Reseller-allowed web_categories on vanity domain (null = all). */
  allowedCategoryIds: number[] | null
  allowedCategoryMetals: Record<string, string[]> | null
  /** Invest (SIP) available to customers on this host (`reseller_invest_enabled`). */
  investEnabled: boolean
  /** Slab R margin % on custom-domain catalog (from `users.reseller_slab_settings.slab_r.margin_pct`). */
  storefrontMarginPct: number
  /** Reseller staff toggle — show MRP (behind box) on product cards for customers. */
  showMrpBehindBox: boolean
  /** Weight-only storefront — hide prices & cart (admin `reseller_hide_prices`). */
  hidePrices: boolean
  /** Show live PCS on product cards (admin `reseller_show_live_stock`). */
  showLiveStock: boolean
  /** Custom homepage + Profile → Your website (admin toggle). */
  storefrontWebsiteEnabled: boolean
  /** OTP required before storefront / shared-catalogue cart on this host. */
  sharedCatalogOtpEnabled: boolean
  /** Vanity-host website/catalogue subscription (null on KC platform host). */
  websiteSubscription: Pick<ResellerModuleAccess, 'hasAccess' | 'status' | 'headline' | 'detail'> | null
}

const defaultBranding: EffectiveResellerBranding = {
  businessName: 'KC Jewellers',
  logoUrl: null,
  active: false,
  customDomainHost: false,
  contactPhoneDigits: null,
  allowedCategoryIds: null,
  allowedCategoryMetals: null,
  investEnabled: true,
  storefrontMarginPct: 0,
  showMrpBehindBox: false,
  hidePrices: false,
  showLiveStock: false,
  storefrontWebsiteEnabled: false,
  sharedCatalogOtpEnabled: false,
  websiteSubscription: null,
}

const Ctx = createContext<EffectiveResellerBranding>(defaultBranding)

export function ResellerBrandingProvider({
  children,
  initialFromHost,
  customDomainHost,
}: {
  children: ReactNode
  initialFromHost: PublicResellerBranding | null
  /** From root layout: middleware signalled a non-default storefront host. */
  customDomainHost: boolean
}) {
  const auth = useAuth()
  const { customerTier } = useCustomerTier()
  const user = auth.user as UserBranding | undefined

  const value = useMemo((): EffectiveResellerBranding => {
    if (initialFromHost?.businessName || initialFromHost?.logoUrl || initialFromHost?.contactPhoneDigits) {
      return {
        businessName: initialFromHost.businessName || 'Partner',
        logoUrl: initialFromHost.logoUrl || null,
        active: true,
        customDomainHost,
        contactPhoneDigits: initialFromHost.contactPhoneDigits || null,
        allowedCategoryIds: initialFromHost.allowedCategoryIds ?? null,
        allowedCategoryMetals: initialFromHost.allowedCategoryMetals ?? null,
        investEnabled: initialFromHost.investEnabled,
        storefrontMarginPct: initialFromHost.storefrontMarginPct ?? 0,
        showMrpBehindBox: initialFromHost.showMrpBehindBox ?? false,
        hidePrices: initialFromHost.hidePrices ?? false,
        showLiveStock: initialFromHost.showLiveStock ?? false,
        storefrontWebsiteEnabled: initialFromHost.storefrontWebsiteEnabled ?? false,
        sharedCatalogOtpEnabled: initialFromHost.sharedCatalogOtpEnabled ?? false,
        websiteSubscription: initialFromHost.websiteSubscription ?? null,
      }
    }
    if (customerTier === CUSTOMER_TIER.RESELLER && auth.isAuthenticated && user) {
      const wholesale = user as WholesaleUserFields & UserBranding
      const bn = wholesale.business_name?.trim()
      const logo = wholesale.logo_url?.trim()
      const mob = String(wholesale.mobile_number || '').replace(/\D/g, '')
      const contactPhoneDigits = mob.length >= 10 ? mob.slice(-10) : mob.length > 0 ? mob : null
      const rawIds = wholesale.allowed_category_ids
      const allowedCategoryIds = Array.isArray(rawIds)
        ? rawIds.map((n) => parseInt(String(n), 10)).filter((n) => Number.isFinite(n) && n > 0)
        : null
      const allowedCategoryMetals =
        wholesale.allowed_category_metals && typeof wholesale.allowed_category_metals === 'object'
          ? wholesale.allowed_category_metals
          : null
      if (bn || logo || (allowedCategoryIds && allowedCategoryIds.length > 0)) {
        return {
          businessName: bn || 'Partner store',
          logoUrl: logo || null,
          active: true,
          customDomainHost: false,
          contactPhoneDigits,
          allowedCategoryIds: allowedCategoryIds?.length ? allowedCategoryIds : null,
          allowedCategoryMetals,
          investEnabled: true,
          storefrontMarginPct: 0,
          showMrpBehindBox: false,
          hidePrices: false,
          showLiveStock: false,
          storefrontWebsiteEnabled: false,
          sharedCatalogOtpEnabled: false,
          websiteSubscription: null,
        }
      }
    }
    return {
      businessName: 'KC Jewellers',
      logoUrl: null,
      active: false,
      customDomainHost: false,
      contactPhoneDigits: null,
      allowedCategoryIds: null,
      allowedCategoryMetals: null,
      investEnabled: true,
      storefrontMarginPct: 0,
      showMrpBehindBox: false,
      hidePrices: false,
      showLiveStock: false,
      storefrontWebsiteEnabled: false,
      sharedCatalogOtpEnabled: false,
      websiteSubscription: null,
    }
  }, [initialFromHost, customDomainHost, customerTier, auth.isAuthenticated, user])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useResellerBranding() {
  return useContext(Ctx)
}
