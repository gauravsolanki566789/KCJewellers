"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import axios from "@/lib/axios";
import { cachedGet, invalidateCachedGet } from "@/lib/api-get-cache";
import type { Item } from "@/lib/pricing";
import {
  DEFAULT_CATALOG_RETAIL_BROWSE_BY_METAL,
  parseCatalogRetailBrowseByMetal,
  type CatalogRetailBrowseByMetal,
} from "@/lib/catalog-retail-tags";
import { useCustomerTier } from "@/context/CustomerTierContext";
import { KC_RATES_UPDATED_EVENT } from "@/lib/reseller-rates-events";
import { catalogApiQueryForStorefront, ratesApiQueryForStorefront } from "@/lib/storefront-domain";
import { useResellerBranding } from "@/context/ResellerBrandingContext";
import { useAuth } from "@/hooks/useAuth";
import { CUSTOMER_TIER, type WholesaleUserFields } from "@/lib/customer-tier";
import {
  applyAllowedCategoryMetalsToCatalogTree,
  filterCatalogForResellerScope,
} from "@/lib/reseller-catalog-scope";

export type CatalogTreeCategory = {
  id: number;
  name: string;
  slug: string;
  image_url?: string;
  subcategories: {
    id: number;
    name: string;
    slug: string;
    /** Admin-ordered list of `design_group` keys (ERP itemCode); merged with live product groups on the storefront. */
    design_group_order?: string[] | null;
    /** Retail tag — `web_subcategories.audience` (women, men, kids, unisex) */
    audience?: string | null;
    /** Retail tag — `web_subcategories.product_type` */
    product_type?: string | null;
    products: Item[];
  }[];
};

type CatalogDataContextValue = {
  categories: CatalogTreeCategory[];
  rates: unknown[];
  /** True only until the first catalogue + rates fetch completes (skipped when SSR snapshot exists). */
  isBootstrapping: boolean;
  isRefreshing: boolean;
  refresh: () => Promise<void>;
  /** Per-metal Shop for toggles (`app_settings.catalog_retail_browse_{gold|silver|diamond}`). Gift Items never uses Shop for. */
  retailBrowseByMetal: CatalogRetailBrowseByMetal;
  /** @deprecated true when any of gold/silver/diamond has Shop for enabled */
  retailBrowseEnabled: boolean;
};

const CatalogDataContext = createContext<CatalogDataContextValue | null>(null);

export function CatalogDataProvider({
  children,
  /** Snapshot from GET /api/catalog + /api/rates/display — SSR HTML matches what crawlers index. */
  initialCategories,
  initialRates,
}: {
  children: ReactNode;
  initialCategories?: CatalogTreeCategory[];
  initialRates?: unknown[];
}) {
  const url = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
  const hasUsableSsrSnapshot =
    Array.isArray(initialCategories) && initialCategories.length > 0;
  const serverSeeded = initialCategories !== undefined;
  const [rawCategories, setRawCategories] = useState<CatalogTreeCategory[]>(
    () => initialCategories ?? [],
  );
  const [rates, setRates] = useState<unknown[]>(() =>
    Array.isArray(initialRates) ? initialRates : [],
  );
  const [isBootstrapping, setIsBootstrapping] = useState(!hasUsableSsrSnapshot);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [retailBrowseByMetal, setRetailBrowseByMetal] = useState<CatalogRetailBrowseByMetal>(
    () => ({ ...DEFAULT_CATALOG_RETAIL_BROWSE_BY_METAL }),
  );
  const auth = useAuth();
  const { tierReady, customerTier } = useCustomerTier();
  const { customDomainHost, allowedCategoryIds, allowedCategoryMetals } = useResellerBranding();
  const applyRetailSettings = useCallback((data: { retail_browse_by_metal?: unknown; retail_browse_enabled?: boolean }) => {
    const byMetal = parseCatalogRetailBrowseByMetal(data?.retail_browse_by_metal);
    if (
      data?.retail_browse_by_metal == null &&
      data?.retail_browse_enabled != null
    ) {
      const on = !!data.retail_browse_enabled;
      setRetailBrowseByMetal({ gold: on, silver: on, diamond: on });
      return;
    }
    setRetailBrowseByMetal(byMetal);
  }, []);

  const retailBrowseEnabled =
    retailBrowseByMetal.gold || retailBrowseByMetal.silver || retailBrowseByMetal.diamond;
  const categories = useMemo(() => {
    if (!tierReady) return rawCategories;
    let tree = rawCategories;
    const sessionUser = auth.user as WholesaleUserFields | undefined;
    const sessionResellerOnKc =
      !customDomainHost &&
      auth.isAuthenticated === true &&
      customerTier === CUSTOMER_TIER.RESELLER;

    if (customDomainHost) {
      /**
       * Vanity host: GET /api/catalog?domain=… is already scoped server-side.
       * Re-filtering by cached category ids left only Kumudu-thin forks (e.g. AIR COLLECTION).
       */
      if (allowedCategoryMetals && Object.keys(allowedCategoryMetals).length > 0) {
        tree = applyAllowedCategoryMetalsToCatalogTree(
          tree,
          allowedCategoryMetals,
        ) as CatalogTreeCategory[];
      }
      return tree;
    }

    const scopeIds = sessionResellerOnKc ? sessionUser?.allowed_category_ids : null;
    const scopeMetals = sessionResellerOnKc ? sessionUser?.allowed_category_metals : null;

    if (scopeIds?.length) {
      tree = filterCatalogForResellerScope(tree, scopeIds, scopeMetals, {
        categoryIdsOnly: false,
      }) as CatalogTreeCategory[];
    } else if (scopeMetals && Object.keys(scopeMetals).length > 0) {
      tree = applyAllowedCategoryMetalsToCatalogTree(
        tree,
        scopeMetals,
      ) as CatalogTreeCategory[];
    }
    return tree;
  }, [
    tierReady,
    rawCategories,
    customDomainHost,
    allowedCategoryIds,
    allowedCategoryMetals,
    auth.isAuthenticated,
    auth.user,
    customerTier,
  ]);

  const bootstrap = useCallback(async () => {
    try {
      const catalogQ = catalogApiQueryForStorefront();
      const ratesQ = ratesApiQueryForStorefront();
      const catalogUrl = `${url}/api/catalog${catalogQ}`;
      const ratesUrl = `${url}/api/rates/display${ratesQ}`;
      const retailUrl = `${url}/api/public/catalog-retail-settings`;
      const [catalogRes, ratesRes, retailRes] = await Promise.all([
        cachedGet(catalogUrl, () => axios.get(catalogUrl)),
        cachedGet(ratesUrl, () => axios.get(ratesUrl)),
        cachedGet(retailUrl, () => axios.get(retailUrl)),
      ]);
      setRawCategories(catalogRes.data?.categories ?? []);
      setRates(ratesRes.data?.rates ?? []);
      applyRetailSettings(retailRes.data ?? {});
    } catch {
      setRawCategories([]);
      setRates([]);
      setRetailBrowseByMetal({ ...DEFAULT_CATALOG_RETAIL_BROWSE_BY_METAL });
    } finally {
      setIsBootstrapping(false);
    }
  }, [url, applyRetailSettings]);

  useEffect(() => {
    if (!hasUsableSsrSnapshot) return;
    const retailUrl = `${url}/api/public/catalog-retail-settings`;
    cachedGet(retailUrl, () => axios.get(retailUrl))
      .then((res) => applyRetailSettings(res.data ?? {}))
      .catch(() => setRetailBrowseByMetal({ ...DEFAULT_CATALOG_RETAIL_BROWSE_BY_METAL }));
  }, [url, hasUsableSsrSnapshot, applyRetailSettings]);

  useEffect(() => {
    if (hasUsableSsrSnapshot) return;
    bootstrap();
  }, [bootstrap, hasUsableSsrSnapshot]);

  /** Reseller KC login: drop cached public catalogue so /api/catalog returns scoped tree (session cookie). */
  const resellerScopeKey = useMemo(() => {
    const u = auth.user as WholesaleUserFields | undefined;
    if (!tierReady || customDomainHost || customerTier !== CUSTOMER_TIER.RESELLER) return "";
    const ids = Array.isArray(u?.allowed_category_ids) ? u!.allowed_category_ids!.join(",") : "";
    return `${auth.isAuthenticated === true}:${ids}`;
  }, [
    tierReady,
    customDomainHost,
    customerTier,
    auth.isAuthenticated,
    auth.user,
  ]);

  useEffect(() => {
    if (!resellerScopeKey || !tierReady) return;
    const catalogUrl = `${url}/api/catalog${catalogApiQueryForStorefront()}`;
    invalidateCachedGet(catalogUrl);
    cachedGet(catalogUrl, () => axios.get(catalogUrl))
      .then((catalogRes) => {
        setRawCategories(catalogRes.data?.categories ?? []);
      })
      .catch(() => {
        /* keep prior tree */
      });
  }, [resellerScopeKey, tierReady, url]);

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const catalogQ = catalogApiQueryForStorefront();
      const ratesQ = ratesApiQueryForStorefront();
      const catalogUrl = `${url}/api/catalog${catalogQ}`;
      const ratesUrl = `${url}/api/rates/display${ratesQ}`;
      const retailUrl = `${url}/api/public/catalog-retail-settings`;
      invalidateCachedGet(catalogUrl);
      invalidateCachedGet(ratesUrl);
      invalidateCachedGet(retailUrl);
      const [catalogRes, ratesRes, retailRes] = await Promise.all([
        cachedGet(catalogUrl, () => axios.get(catalogUrl)),
        cachedGet(ratesUrl, () => axios.get(ratesUrl)),
        cachedGet(retailUrl, () => axios.get(retailUrl)),
      ]);
      setRawCategories(catalogRes.data?.categories ?? []);
      setRates(ratesRes.data?.rates ?? []);
      applyRetailSettings(retailRes.data ?? {});
    } finally {
      setIsRefreshing(false);
    }
  }, [url, applyRetailSettings]);

  useEffect(() => {
    const onRatesUpdated = () => {
      void refresh();
    };
    window.addEventListener(KC_RATES_UPDATED_EVENT, onRatesUpdated);
    return () => window.removeEventListener(KC_RATES_UPDATED_EVENT, onRatesUpdated);
  }, [refresh]);

  const value = useMemo(
    () => ({
      categories,
      rates,
      isBootstrapping,
      isRefreshing,
      refresh,
      retailBrowseByMetal,
      retailBrowseEnabled,
    }),
    [
      categories,
      rates,
      isBootstrapping,
      isRefreshing,
      refresh,
      retailBrowseByMetal,
      retailBrowseEnabled,
    ],
  );

  return (
    <CatalogDataContext.Provider value={value}>
      {children}
    </CatalogDataContext.Provider>
  );
}

export function useCatalogData(): CatalogDataContextValue {
  const ctx = useContext(CatalogDataContext);
  if (!ctx) {
    throw new Error("useCatalogData must be used within CatalogDataProvider");
  }
  return ctx;
}
