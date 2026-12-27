import type { ResellerErpModuleId } from '@/lib/reseller-erp-modules'

/** Always hidden until Jainav unlock — not overridable by tab layout save. */
export const JAINAV_ONLY_MODULE_IDS: ResellerErpModuleId[] = [
  'rol',
  'jainav',
  'jainav-bills',
  'jainav-estimates',
  'jainav-ssr',
  'stock-reports',
  'stock-check',
  'jainav-ledger',
  'profits',
]

/** Never hide these behind Jainav, even if an old tab-layout save listed them. */
const NEVER_JAINAV_LOCK_IDS = new Set<string>([
  'billing',
  'sales-bills',
  'credit-bills',
  'debit-notes',
  'sales-return',
  'orders',
  'order-taking',
  'estimations',
  'approval-issue',
  'metal-issue',
  'customers',
  'customer-routing',
  'metal-routing',
  'ledger',
  'products',
  'running-tags',
  'design-master',
  'floors',
  'tag-splitting',
  'tag-lookup',
  'barcoding',
  'scanner',
  'rate-uncut',
  'slabs',
  'gst',
  'e-invoice',
  'e-way',
  'tally',
  'integrations',
  'hardware',
  'print-formats',
  'estimate-narrations',
  'erp-users',
])

/** Single list: tabs hidden in admin mode until Jainav unlock (F9Rs* + Enter). */
export type ErpNavVisibility = {
  jainavUnlockTabs: ResellerErpModuleId[]
}

/** All ERP workspace modules shown in quick-nav / hub (excludes removed modules). */
export const ERP_NAV_MODULE_ORDER: ResellerErpModuleId[] = [
  'billing',
  'estimations',
  'approval-issue',
  'metal-issue',
  'sales-bills',
  'products',
  'running-tags',
  'customers',
  'customer-routing',
  'ledger',
  'sales-return',
  'credit-bills',
  'debit-notes',
  'orders',
  'order-taking',
  'metal-routing',
  'sales-reports',
  'design-master',
  'floors',
  'tag-splitting',
  'barcoding',
  'scanner',
  'rol',
  'rate-uncut',
  'slabs',
  'gst',
  'e-invoice',
  'e-way',
  'tally',
  'integrations',
  'hardware',
  'print-formats',
  'estimate-narrations',
  'backup',
  'offline',
  'erp-users',
  'jainav',
  'jainav-bills',
  'jainav-estimates',
  'jainav-ssr',
  'stock-reports',
  'stock-check',
  'jainav-ledger',
  'profits',
]

/** Primary tabs for staff quick navigation */
export const ERP_QUICK_NAV_IDS: ResellerErpModuleId[] = [
  'billing',
  'estimations',
  'approval-issue',
  'metal-issue',
  'sales-bills',
  'products',
  'running-tags',
  'customers',
  'customer-routing',
  'ledger',
  'sales-return',
  'credit-bills',
  'debit-notes',
  'orders',
  'order-taking',
  'metal-routing',
  'sales-reports',
  'tag-splitting',
  'backup',
  'offline',
  'jainav',
  'jainav-bills',
  'jainav-estimates',
  'jainav-ssr',
  'stock-reports',
  'stock-check',
  'jainav-ledger',
  'profits',
]

/** Default: these tabs require Jainav unlock for admin */
export const DEFAULT_ERP_JAINAV_UNLOCK_TABS: ResellerErpModuleId[] = [
  'jainav',
  'jainav-bills',
  'jainav-estimates',
  'jainav-ssr',
  'stock-reports',
  'jainav-ledger',
  'profits',
  'offline',
  'rol',
]

export const DEFAULT_ERP_NAV_VISIBILITY: ErpNavVisibility = {
  jainavUnlockTabs: DEFAULT_ERP_JAINAV_UNLOCK_TABS,
}

const VALID_NAV_IDS = new Set<string>(ERP_NAV_MODULE_ORDER)

export function normalizeErpNavVisibility(raw: unknown): ErpNavVisibility {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}

  const pick = (arr: unknown): ResellerErpModuleId[] => {
    if (!Array.isArray(arr)) return []
    return arr
      .map((x) => String(x))
      .filter((id): id is ResellerErpModuleId => VALID_NAV_IDS.has(id))
  }

  const mergeMandatory = (ids: ResellerErpModuleId[]) => {
    const set = new Set<ResellerErpModuleId>(ids)
    for (const id of JAINAV_ONLY_MODULE_IDS) set.add(id)
    return Array.from(set).filter((id) => VALID_NAV_IDS.has(id) && !NEVER_JAINAV_LOCK_IDS.has(id))
  }

  // New format: { jainavUnlockTabs: [...] }
  if (Array.isArray(obj.jainavUnlockTabs)) {
    const ids = pick(obj.jainavUnlockTabs)
    return {
      jainavUnlockTabs: mergeMandatory(ids.length ? ids : DEFAULT_ERP_JAINAV_UNLOCK_TABS),
    }
  }

  // Legacy format: { adminTabs, jainavTabs } — only jainavTabs defines unlock-only tabs
  if (Array.isArray(obj.jainavTabs)) {
    const ids = pick(obj.jainavTabs)
    return {
      jainavUnlockTabs: mergeMandatory(ids.length ? ids : DEFAULT_ERP_JAINAV_UNLOCK_TABS),
    }
  }

  return {
    jainavUnlockTabs: mergeMandatory(DEFAULT_ERP_JAINAV_UNLOCK_TABS),
  }
}

export function resolveVisibleNavModuleIds(opts: {
  jainavUnlocked: boolean
  isAdminOperator: boolean
  navVisibility?: ErpNavVisibility | null
}): Set<string> {
  const vis = opts.navVisibility ?? DEFAULT_ERP_NAV_VISIBILITY
  const hidden = new Set<string>([...vis.jainavUnlockTabs, ...JAINAV_ONLY_MODULE_IDS])
  const visible = new Set<string>(opts.isAdminOperator ? ERP_NAV_MODULE_ORDER : ERP_QUICK_NAV_IDS)

  if (!opts.jainavUnlocked) {
    for (const id of hidden) visible.delete(id)
  }

  return visible
}

/** True when this tab is hidden until Jainav unlock (admin-configured only). */
export function moduleRequiresJainavUnlock(
  moduleId: string,
  navVisibility?: ErpNavVisibility | null,
): boolean {
  if (NEVER_JAINAV_LOCK_IDS.has(moduleId)) return false
  const vis = navVisibility ?? DEFAULT_ERP_NAV_VISIBILITY
  if (JAINAV_ONLY_MODULE_IDS.includes(moduleId as ResellerErpModuleId)) return true
  return vis.jainavUnlockTabs.includes(moduleId as ResellerErpModuleId)
}

export function orderNavModuleIds(ids: Set<string>): ResellerErpModuleId[] {
  const ordered: ResellerErpModuleId[] = ERP_NAV_MODULE_ORDER.filter((id) => ids.has(id))
  for (const id of ids) {
    if (!ordered.includes(id as ResellerErpModuleId)) ordered.push(id as ResellerErpModuleId)
  }
  return ordered
}
