'use client'

import { useEffect, useMemo } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import { usePathname } from 'next/navigation'
import { useCart } from '@/context/CartContext'
import { invalidateAuthCache, useAuth } from '@/hooks/useAuth'
import { useLoginModal } from '@/context/LoginModalContext'
import {
  Home,
  ShoppingCart,
  User,
  LogOut,
  TrendingUp,
  LineChart,
  Package,
  BookMarked,
  Store,
} from 'lucide-react'
import axios from 'axios'
import {
  CATALOG_PATH,
  HOME_PATH,
  PROFILE_PATH,
  PROFILE_LEDGER_PATH,
  RATES_PATH,
  SIP_PATH,
  WHOLESALE_ORDER_PATH,
} from '@/lib/routes'
import { useCustomerTier } from '@/context/CustomerTierContext'
import { useResellerBranding } from '@/context/ResellerBrandingContext'
import SmartSearch from '@/components/SmartSearch'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useAdminInboxSummary } from '@/hooks/useAdminInboxSummary'
import { useResellerInboxSummary } from '@/hooks/useResellerInboxSummary'
import { userCanCallStrictAdminApi } from '@/lib/admin-access'
import { formatAdminInboxBadge } from '@/lib/admin-inbox-summary'
import { CUSTOMER_TIER } from '@/lib/customer-tier'
import { getOgImagePath } from '@/lib/og-image'
import { isStorefrontInvestAvailable } from '@/lib/storefront-invest'

const KC_LOGO_PATH = getOgImagePath()

type UserType = { email?: string; name?: string; role?: string; mobile_number?: string }

function navIsActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false
  if (href === '/') return pathname === '/'
  if (href === CATALOG_PATH) {
    return (
      pathname === CATALOG_PATH ||
      pathname.startsWith(`${CATALOG_PATH}/`) ||
      pathname.startsWith('/products/')
    )
  }
  if (href === PROFILE_PATH) {
    return pathname === PROFILE_PATH || pathname.startsWith(`${PROFILE_PATH}/`)
  }
  if (href === WHOLESALE_ORDER_PATH) {
    return pathname === WHOLESALE_ORDER_PATH || pathname.startsWith(`${WHOLESALE_ORDER_PATH}/`)
  }
  if (href === PROFILE_LEDGER_PATH) {
    return pathname === PROFILE_LEDGER_PATH || pathname.startsWith(`${PROFILE_LEDGER_PATH}/`)
  }
  return pathname === href || pathname.startsWith(`${href}/`)
}

const BOTTOM_NAV: Array<{
  href: string
  icon: typeof Home
  label: string
  shortLabel?: string
}> = [
  { href: CATALOG_PATH, icon: Home, label: 'Home' },
  { href: RATES_PATH, icon: LineChart, label: "Today's Rates", shortLabel: 'Rates' },
  { href: SIP_PATH, icon: TrendingUp, label: 'Invest' },
  { href: PROFILE_PATH, icon: User, label: 'Profile' },
]

export default function Navbar() {
  const router = useRouter()
  const pathname = usePathname()
  const isMdUp = useMediaQuery('(min-width: 768px)', false)
  const isSharedBrochure = pathname?.startsWith('/shared/')
  const { items, openCart, pieceCount } = useCart()
  const auth = useAuth()
  const { hasB2bPortalAccess, customerTier } = useCustomerTier()
  const {
    businessName,
    logoUrl,
    active: resellerBrandingActive,
    customDomainHost,
    investEnabled,
    storefrontWebsiteEnabled,
  } = useResellerBranding()
  const storefrontInvestAvailable = isStorefrontInvestAvailable(customDomainHost, investEnabled)
  const vanityWebsiteHome = customDomainHost && storefrontWebsiteEnabled
  const homeHref = vanityWebsiteHome ? '/' : CATALOG_PATH
  const baseNavItems = useMemo(() => {
    return BOTTOM_NAV.map((item) =>
      item.href === CATALOG_PATH ? { ...item, href: homeHref } : item,
    ).filter((item) => {
      if (item.href === SIP_PATH && !storefrontInvestAvailable) return false
      return true
    })
  }, [homeHref, storefrontInvestAvailable])

  /** Mobile dock only — desktop keeps a single Shop link below this list. */
  const mobileNavItems = useMemo(() => {
    const items = [...baseNavItems]
    if (vanityWebsiteHome) {
      const shop = {
        href: CATALOG_PATH,
        icon: Store,
        label: 'Shop',
        shortLabel: 'Shop',
      }
      const profileIdx = items.findIndex((item) => item.href === PROFILE_PATH)
      if (profileIdx >= 0) items.splice(profileIdx, 0, shop)
      else items.push(shop)
    }
    return items
  }, [baseNavItems, vanityWebsiteHome])

  useEffect(() => {
    const hrefs = new Set<string>([homeHref, CATALOG_PATH, RATES_PATH, PROFILE_PATH])
    if (vanityWebsiteHome) hrefs.add(CATALOG_PATH)
    if (storefrontInvestAvailable) hrefs.add(SIP_PATH)
    for (const href of hrefs) {
      try {
        router.prefetch(href)
      } catch {
        /* ignore */
      }
    }
  }, [router, homeHref, storefrontInvestAvailable, vanityWebsiteHome])
  const { open: openLoginModal } = useLoginModal()
  const user = auth.user as UserType | undefined
  const count = pieceCount || items.reduce((sum, i) => sum + i.qty, 0)
  const openSignIn = () => {
    const returnTo =
      typeof window !== 'undefined'
        ? window.location.pathname + window.location.search
        : pathname || HOME_PATH
    openLoginModal(returnTo)
  }

  const strictAdminInbox = userCanCallStrictAdminApi(user)
  const isResellerTier = customerTier === CUSTOMER_TIER.RESELLER
  const { data: adminInbox } = useAdminInboxSummary(
    !!auth.isAuthenticated && strictAdminInbox,
  )
  const { data: resellerInbox } = useResellerInboxSummary(
    !!auth.isAuthenticated && isResellerTier,
  )
  const adminAttention =
    adminInbox && adminInbox.navAttentionCount > 0
      ? formatAdminInboxBadge(adminInbox.navAttentionCount)
      : ''
  const resellerAttention =
    resellerInbox && resellerInbox.navAttentionCount > 0
      ? formatAdminInboxBadge(resellerInbox.navAttentionCount)
      : ''
  const profileAttentionCount =
    (adminInbox?.navAttentionCount ?? 0) + (resellerInbox?.navAttentionCount ?? 0)
  const profileAttention =
    profileAttentionCount > 0 ? formatAdminInboxBadge(Math.min(99, profileAttentionCount)) : ''

  const handleLogout = async () => {
    const url = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000'
    try {
      invalidateAuthCache()
      await axios.get(`${url}/api/auth/logout`, { withCredentials: true })
      window.location.href = vanityWebsiteHome ? '/' : HOME_PATH
    } catch (error) {
      console.error('Logout error:', error)
      window.location.href = vanityWebsiteHome ? '/' : HOME_PATH
    }
  }

  if (isSharedBrochure) {
    return null
  }

  const CartButton = ({ className = '' }: { className?: string }) => (
    <button
      type="button"
      onClick={openCart}
      className={`kc-icon-btn relative size-9 shrink-0 sm:size-10 ${className}`}
      aria-label={`Cart${count > 0 ? `, ${count} items` : ''}`}
      title="Cart"
    >
      <ShoppingCart className="size-[1.125rem]" strokeWidth={1.5} />
      {count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
          {count > 99 ? '99+' : count}
        </span>
      )}
    </button>
  )

  return (
    <>
      <header className="kc-header-bar safe-area-pt fixed left-0 right-0 top-0 z-50">
        <div className="mx-auto max-w-6xl px-3 sm:px-4 md:px-5">
          <div className="grid h-12 grid-cols-[minmax(0,auto)_minmax(0,1fr)_auto] items-center gap-1.5 sm:gap-3 md:h-14 md:gap-4">
            <div className="min-w-0 max-w-[42vw] sm:max-w-none">
              <Link href={homeHref} className="flex min-w-0 items-center gap-2 sm:gap-2.5">
                {resellerBrandingActive && logoUrl ? (
                  <span className="relative block size-8 shrink-0 overflow-hidden rounded-md bg-white ring-1 ring-slate-700/30 md:size-9">
                    <Image
                      src={logoUrl}
                      alt={businessName}
                      fill
                      className="object-contain p-0.5"
                      sizes="36px"
                      unoptimized
                    />
                  </span>
                ) : resellerBrandingActive ? (
                  <span
                    className="flex size-8 shrink-0 items-center justify-center rounded-md bg-white/90 text-sm font-semibold text-slate-800 ring-1 ring-slate-700/30 md:size-9 md:text-base"
                    aria-hidden
                  >
                    {businessName.slice(0, 1).toUpperCase()}
                  </span>
                ) : (
                  <span className="relative block size-8 shrink-0 overflow-hidden rounded-full bg-white ring-1 ring-amber-500/20 md:size-9">
                    <Image
                      src={KC_LOGO_PATH}
                      alt="KC Jewellers"
                      fill
                      className="object-contain p-0.5"
                      sizes="36px"
                      priority
                    />
                  </span>
                )}
                <span className="kc-brand-text truncate text-[0.875rem] sm:text-base md:text-lg">
                  {resellerBrandingActive ? businessName : 'KC Jewellers'}
                </span>
              </Link>
            </div>

            <div className="min-w-0 justify-self-stretch md:max-w-xl md:justify-self-center lg:max-w-2xl">
              <SmartSearch compact={!isMdUp} className="flex items-center" />
            </div>

            <div className="flex shrink-0 items-center justify-end gap-0 sm:gap-0.5">
              {auth.isAuthenticated && hasB2bPortalAccess && (
                <div className="flex items-center gap-0 md:hidden">
                  <Link
                    href={WHOLESALE_ORDER_PATH}
                    className={`kc-icon-btn size-9 ${navIsActive(pathname, WHOLESALE_ORDER_PATH) ? 'text-emerald-600' : ''}`}
                    aria-label="Wholesale"
                    title="Wholesale"
                  >
                    <Package className="size-[1.125rem]" strokeWidth={1.5} />
                  </Link>
                  <Link
                    href={PROFILE_LEDGER_PATH}
                    className={`kc-icon-btn size-9 ${navIsActive(pathname, PROFILE_LEDGER_PATH) ? 'text-emerald-600' : ''}`}
                    aria-label="Ledger"
                    title="Ledger"
                  >
                    <BookMarked className="size-[1.125rem]" strokeWidth={1.5} />
                  </Link>
                </div>
              )}

              {auth.hasChecked && !auth.isAuthenticated && (
                <button
                  type="button"
                  onClick={openSignIn}
                  className="inline-flex h-8 shrink-0 items-center justify-center rounded-full border border-slate-700/40 bg-white/90 px-2.5 text-[10px] font-medium tracking-wide text-slate-600 transition-colors hover:border-amber-500/35 hover:text-amber-600 sm:h-9 sm:px-3.5 sm:text-xs"
                >
                  Sign in
                </button>
              )}

              {auth.hasChecked && auth.isAuthenticated && user && (
                <>
                  <Link
                    href={PROFILE_PATH}
                    className={`kc-icon-btn relative size-9 md:hidden ${navIsActive(pathname, PROFILE_PATH) ? 'text-slate-100' : ''}`}
                    aria-label={
                      profileAttention ? `Profile, ${profileAttention} updates` : 'Profile'
                    }
                    title="Profile"
                  >
                    <User className="size-[1.125rem]" strokeWidth={1.5} />
                    {profileAttention && (
                      <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-rose-500 px-0.5 text-[8px] font-bold leading-none text-white">
                        {profileAttention}
                      </span>
                    )}
                  </Link>

                  <div className="relative hidden h-9 items-center gap-2 rounded-full border border-slate-700/40 bg-white/70 pl-3 pr-1 md:flex">
                    {profileAttention && (
                      <span
                        className="absolute -right-1 -top-1 z-10 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white shadow-sm"
                        title={
                          adminAttention && resellerAttention
                            ? 'Admin & catalogue inquiries'
                            : adminAttention
                              ? 'Admin inbox'
                              : 'Catalogue inquiries'
                        }
                        aria-hidden
                      >
                        {profileAttention}
                      </span>
                    )}
                    <div className="min-w-0 max-w-[7rem] lg:max-w-[10rem]">
                      <span className="block truncate text-xs font-medium text-slate-100">
                        {user.name ||
                          user.email ||
                          (user.mobile_number ? `+91 ${user.mobile_number}` : 'User')}
                      </span>
                      {user.role === 'super_admin' && (
                        <span className="text-[10px] text-slate-500">Admin</span>
                      )}
                    </div>
                    <button
                      onClick={handleLogout}
                      className="shrink-0 rounded-full p-1.5 text-slate-500 hover:bg-slate-800/30 hover:text-red-500"
                      title="Logout"
                      type="button"
                    >
                      <LogOut className="size-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </>
              )}

              <CartButton />
            </div>
          </div>

          <nav
            className="hidden border-t border-slate-700/25 md:block md:py-2"
            aria-label="Primary navigation"
          >
            <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
              {baseNavItems.map(({ href, label }) => {
                const active = navIsActive(pathname, href)
                return (
                  <Link
                    key={href}
                    href={href}
                    prefetch
                    scroll={false}
                    className={`inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-[12px] font-medium tracking-[0.06em] uppercase transition-colors touch-manipulation ${
                      active
                        ? 'text-amber-600 ring-1 ring-amber-500/25 bg-amber-500/8'
                        : 'text-slate-600 hover:text-[var(--color-jewelry-black,#1a1814)]'
                    }`}
                  >
                    {label}
                  </Link>
                )
              })}
              {vanityWebsiteHome ? (
                <Link
                  href={CATALOG_PATH}
                  prefetch
                  scroll={false}
                  className={`inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-[12px] font-medium tracking-[0.06em] uppercase transition-colors touch-manipulation ${
                    navIsActive(pathname, CATALOG_PATH)
                      ? 'text-amber-600 ring-1 ring-amber-500/25 bg-amber-500/8'
                      : 'text-slate-600 hover:text-[var(--color-jewelry-black,#1a1814)]'
                  }`}
                >
                  Shop
                </Link>
              ) : null}

              {auth.isAuthenticated && hasB2bPortalAccess && (
                <>
                  <span className="mx-1.5 h-3.5 w-px shrink-0 bg-slate-700/40" aria-hidden />
                  <Link
                    href={WHOLESALE_ORDER_PATH}
                    className={`inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-[12px] font-medium tracking-[0.06em] uppercase transition-colors ${
                      navIsActive(pathname, WHOLESALE_ORDER_PATH)
                        ? 'text-emerald-600 ring-1 ring-emerald-500/20 bg-emerald-500/5'
                        : 'text-slate-500 hover:text-emerald-600'
                    }`}
                  >
                    Wholesale
                  </Link>
                  <Link
                    href={PROFILE_LEDGER_PATH}
                    className={`inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-[12px] font-medium tracking-[0.06em] uppercase transition-colors ${
                      navIsActive(pathname, PROFILE_LEDGER_PATH)
                        ? 'text-emerald-600 ring-1 ring-emerald-500/20 bg-emerald-500/5'
                        : 'text-slate-500 hover:text-emerald-600'
                    }`}
                  >
                    Ledger
                  </Link>
                </>
              )}
            </div>
          </nav>
        </div>
      </header>

      <nav
        className="kc-mobile-nav-dock safe-area-pb fixed bottom-0 left-0 right-0 z-50 md:hidden"
        aria-label="Mobile navigation"
      >
        <div className="flex min-h-[48px] items-stretch justify-around px-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] pt-1">
          {mobileNavItems.map(({ href, icon: Icon, label, shortLabel }) => {
            const active = navIsActive(pathname, href)
            const profileDot = href === PROFILE_PATH && profileAttention
            return (
              <Link
                key={`${href}-${label}`}
                href={href}
                prefetch
                scroll={false}
                aria-label={
                  profileDot ? `${label}, ${profileAttention} updates` : label
                }
                className={`kc-mobile-nav-link touch-manipulation active:scale-[0.97] ${
                  active ? 'kc-mobile-nav-link--active' : ''
                }`}
              >
                <span className="relative flex size-[1.25rem] shrink-0 items-center justify-center">
                  <Icon strokeWidth={1.5} className="opacity-90" aria-hidden />
                  {profileDot ? (
                    <span className="absolute -right-1.5 -top-1 flex h-3 min-w-3 items-center justify-center rounded-full bg-rose-500 px-0.5 text-[7px] font-bold leading-none text-white">
                      {profileAttention}
                    </span>
                  ) : null}
                </span>
                <span className="max-w-full truncate px-0.5 text-center text-[9px] font-medium leading-tight tracking-wide">
                  {shortLabel ?? label}
                </span>
              </Link>
            )
          })}
        </div>
      </nav>

      <div
        className="h-[var(--kc-header-stack-mobile)] shrink-0 md:h-[var(--kc-header-stack-desktop)]"
        data-kc-nav-spacer
        aria-hidden
      />
    </>
  )
}
