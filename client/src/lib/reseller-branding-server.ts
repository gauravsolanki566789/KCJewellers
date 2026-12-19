import { headers } from "next/headers";
import { normalizeResellerLogoUrl } from "@/lib/normalize-image-url";
import { resellerHostFromHeaders } from "@/lib/storefront-host";
import {
  DEFAULT_KC_THEME_ID,
  normalizeKcThemeId,
} from "@/lib/kc-theme-ids";
import type { ResellerModuleAccess } from "@/lib/reseller-subscription";

export type PublicResellerBranding = {
  businessName: string | null;
  logoUrl: string | null;
  /** 10-digit mobile saved on the reseller user — used for storefront order WhatsApp. */
  contactPhoneDigits: string | null;
  /** Resolved palette id for this reseller host (`kc_theme_id`). */
  kcThemeId: string;
  /** Restricted web_categories for this reseller storefront (empty/null = all). */
  allowedCategoryIds: number[] | null;
  /** Per-category metal scope (e.g. Chain Pendant → gold only). */
  allowedCategoryMetals: Record<string, string[]> | null;
  /** Customer Invest (SIP) on this vanity domain — `users.reseller_invest_enabled`. */
  investEnabled: boolean;
  /** Slab R margin % — adds to catalog prices on this custom domain. */
  storefrontMarginPct: number;
  /** Reseller staff toggle — show MRP (behind box) on product cards. */
  showMrpBehindBox: boolean;
  /** Weight-only storefront — no prices on catalog cards. */
  hidePrices: boolean;
  /** Show live PCS stock on product cards and cap shared-catalogue qty. */
  showLiveStock: boolean;
  /** Admin opt-in: custom homepage + website editor (`users.reseller_storefront_website_enabled`). */
  storefrontWebsiteEnabled: boolean;
  /** Shared-catalogue / storefront cart OTP for this reseller. */
  sharedCatalogOtpEnabled: boolean;
  /** Public compact website/catalogue subscription for this vanity host. */
  websiteSubscription: Pick<ResellerModuleAccess, 'hasAccess' | 'status' | 'headline' | 'detail'> | null;
};

function apiBase(): string {
  const raw = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (!raw) return "http://localhost:4000";
  return raw.replace(/\/$/, "");
}

/** Server-side fetch — used by RootLayout and shared catalogue pages. */
export async function fetchPublicResellerBranding(
  domain: string,
): Promise<PublicResellerBranding | null> {
  const d = domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .split(":")[0]
    .replace(/^www\./, "");
  if (!d) return null;
  const url = `${apiBase()}/api/public/reseller-branding?domain=${encodeURIComponent(d)}`;
  try {
    const res = await fetch(url, { next: { revalidate: 120 } });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      business_name?: string | null;
      logo_url?: string | null;
      contact_phone?: string | null;
      kc_theme_id?: string | null;
      allowed_category_ids?: number[] | null;
      allowed_category_metals?: Record<string, string[]> | null;
      reseller_invest_enabled?: boolean;
      storefront_margin_pct?: number;
      show_mrp_behind_box?: boolean;
      reseller_hide_prices?: boolean;
      reseller_show_live_stock?: boolean;
      storefront_website_enabled?: boolean;
      shared_catalog_otp_enabled?: boolean;
      website_subscription?: {
        hasAccess?: boolean;
        status?: ResellerModuleAccess['status'];
        headline?: string;
        detail?: string;
      } | null;
    };
    const digits = String(data?.contact_phone || "").replace(/\D/g, "");
    const contactPhoneDigits =
      digits.length >= 10 ? digits.slice(-10) : digits.length > 0 ? digits : null;
    if (!data?.business_name && !data?.logo_url && !contactPhoneDigits) return null;
    const rawIds = data?.allowed_category_ids;
    const allowedCategoryIds = Array.isArray(rawIds)
      ? rawIds.map((n) => parseInt(String(n), 10)).filter((n) => Number.isFinite(n) && n > 0)
      : null;
    return {
      businessName: data.business_name || null,
      logoUrl: normalizeResellerLogoUrl(data.logo_url ?? null),
      contactPhoneDigits,
      kcThemeId: normalizeKcThemeId(data?.kc_theme_id, DEFAULT_KC_THEME_ID),
      allowedCategoryIds: allowedCategoryIds?.length ? allowedCategoryIds : null,
      allowedCategoryMetals:
        data?.allowed_category_metals && typeof data.allowed_category_metals === 'object'
          ? (data.allowed_category_metals as Record<string, string[]>)
          : null,
      investEnabled: !!data?.reseller_invest_enabled,
      storefrontMarginPct: Math.max(0, Math.min(1000, Number(data?.storefront_margin_pct) || 0)),
      showMrpBehindBox: !!data?.show_mrp_behind_box,
      hidePrices: !!data?.reseller_hide_prices,
      showLiveStock: !!data?.reseller_show_live_stock,
      storefrontWebsiteEnabled: !!data?.storefront_website_enabled,
      sharedCatalogOtpEnabled: !!data?.shared_catalog_otp_enabled,
      websiteSubscription: data?.website_subscription
        ? {
            hasAccess: data.website_subscription.hasAccess !== false,
            status: data.website_subscription.status || 'open',
            headline: data.website_subscription.headline || '',
            detail: data.website_subscription.detail || '',
          }
        : { hasAccess: true, status: 'open', headline: '', detail: '' },
    };
  } catch {
    return null;
  }
}

/** Reads `x-custom-domain` set by middleware for custom-host storefronts. */
export async function getStorefrontTenantFromHeaders(): Promise<{
  branding: PublicResellerBranding | null;
  customDomainHost: boolean;
}> {
  const h = await headers();
  const raw = resellerHostFromHeaders(h.get("host"), h.get("x-custom-domain"));
  if (!raw) return { branding: null, customDomainHost: false };
  const branding = await fetchPublicResellerBranding(raw);
  return { branding, customDomainHost: true };
}

/** @deprecated Prefer getStorefrontTenantFromHeaders when `customDomainHost` is needed */
export async function getBrandingFromMiddlewareHeader(): Promise<PublicResellerBranding | null> {
  const { branding } = await getStorefrontTenantFromHeaders();
  return branding;
}
