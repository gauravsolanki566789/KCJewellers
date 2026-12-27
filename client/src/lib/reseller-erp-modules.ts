import type { LucideIcon } from 'lucide-react'
import {
  BarChart3,
  Building2,
  Calculator,
  CreditCard,
  Download,
  FileMinus,
  FileText,
  Layers,
  BookMarked,
  LayoutTemplate,
  Package,
  Percent,
  Printer,
  QrCode,
  Receipt,
  ScanLine,
  Search,
  ClipboardCheck,
  ClipboardList,
  Settings2,
  ShoppingBag,
  ShoppingCart,
  Split,
  Tags,
  Truck,
  Undo2,
  UserCog,
  Users,
  Route,
  Scale,
  Vault,
  Warehouse,
  WifiOff,
} from 'lucide-react'
import { RESELLER_ERP_PATH } from '@/lib/routes'
import type { ErpNavVisibility } from '@/lib/erp-nav-visibility'
import { moduleRequiresJainavUnlock, orderNavModuleIds } from '@/lib/erp-nav-visibility'

export type ResellerErpModuleId =
  | 'billing'
  | 'sales-bills'
  | 'credit-bills'
  | 'debit-notes'
  | 'sales-return'
  | 'orders'
  | 'order-taking'
  | 'estimations'
  | 'approval-issue'
  | 'metal-issue'
  | 'customers'
  | 'customer-routing'
  | 'metal-routing'
  | 'ledger'
  | 'products'
  | 'design-master'
  | 'floors'
  | 'hardware'
  | 'print-formats'
  | 'estimate-narrations'
  | 'rol'
  | 'gst'
  | 'slabs'
  | 'sales-reports'
  | 'barcoding'
  | 'tag-splitting'
  | 'tag-lookup'
  | 'tag-editing'
  | 'scanner'
  | 'rate-uncut'
  | 'e-invoice'
  | 'e-way'
  | 'tally'
  | 'integrations'
  | 'erp-users'
  | 'backup'
  | 'jainav'
  | 'jainav-bills'
  | 'jainav-estimates'
  | 'jainav-ssr'
  | 'stock-reports'
  | 'stock-check'
  | 'jainav-ledger'
  | 'profits'
  | 'offline'
  | 'running-tags'
  /** @deprecated use jainav */
  | 'shadow'

export type ResellerErpModule = {
  id: ResellerErpModuleId
  title: string
  short: string
  description: string
  icon: LucideIcon
  group: 'sales' | 'inventory' | 'crm' | 'rates' | 'compliance' | 'tools' | 'jainav'
  /** Live CRUD / API workspace vs settings / guided workspace */
  kind: 'workspace' | 'settings' | 'link'
  href?: string
  /** Visible only after Jainav mode unlock (F9Rs* + Enter) */
  jainavOnly?: boolean
  /** ERP admin operator only (hub + quick nav) */
  adminOnly?: boolean
}

export const RESELLER_ERP_MODULES: ResellerErpModule[] = [
  {
    id: 'billing',
    title: 'Billing',
    short: 'Scan & bill',
    description: '',
    icon: Receipt,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'sales-bills',
    title: 'Sales bills',
    short: 'Completed sales',
    description: '',
    icon: FileText,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'credit-bills',
    title: 'Credit notes',
    short: 'Credit notes',
    description: '',
    icon: CreditCard,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'debit-notes',
    title: 'Debit notes',
    short: 'Debit notes',
    description: '',
    icon: FileMinus,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'sales-return',
    title: 'Sales return',
    short: 'SSR',
    description: '',
    icon: Undo2,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'orders',
    title: 'Order management',
    short: 'Orders',
    description: '',
    icon: ShoppingBag,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'order-taking',
    title: 'Order taking',
    short: 'Order taking',
    description: 'Scan tags, set qty, export photo Excel for the client',
    icon: ShoppingCart,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'metal-routing',
    title: 'Metal routing',
    short: 'Metal routing',
    description: 'Receive & split gold/silver stock by counter (grams)',
    icon: Scale,
    group: 'inventory',
    kind: 'workspace',
  },
  {
    id: 'estimations',
    title: 'Estimation tracking',
    short: 'Estimates',
    description: '',
    icon: Calculator,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'approval-issue',
    title: 'Approval Issue',
    short: 'Approval',
    description: 'Issue stock on delivery challan without a sales bill',
    icon: ClipboardList,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'metal-issue',
    title: 'Metal Issue',
    short: 'Metal Issue',
    description: 'Metal issued to customers (SIV) from ledger — scrap invoice style',
    icon: Scale,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'customers',
    title: 'Customers',
    short: 'CRM',
    description: '',
    icon: Users,
    group: 'crm',
    kind: 'workspace',
  },
  {
    id: 'customer-routing',
    title: 'Customer routing',
    short: 'Staff routing',
    description: 'Walk-in queue, counters & staff performance',
    icon: Route,
    group: 'crm',
    kind: 'workspace',
  },
  {
    id: 'ledger',
    title: 'Payment ledger',
    short: 'Ledger',
    description: '',
    icon: BookMarked,
    group: 'crm',
    kind: 'workspace',
  },
  {
    id: 'products',
    title: 'Products',
    short: 'Stock upload',
    description: '',
    icon: Package,
    group: 'inventory',
    kind: 'workspace',
  },
  {
    id: 'running-tags',
    title: 'Running tags',
    short: 'Running tags',
    description: 'Silver jewellery & silver article 9-digit tags',
    icon: Tags,
    group: 'inventory',
    kind: 'workspace',
  },
  {
    id: 'design-master',
    title: 'Design master',
    short: 'Designs',
    description: 'Style & SKU calculation defaults for stock autofill',
    icon: Layers,
    group: 'inventory',
    kind: 'workspace',
  },
  {
    id: 'floors',
    title: 'Floors & boxes',
    short: 'Floors',
    description: 'Track where stock is placed — floors, boxes & QR labels',
    icon: Building2,
    group: 'inventory',
    kind: 'workspace',
  },
  {
    id: 'rol',
    title: 'Reorder levels (ROL)',
    short: 'ROL',
    description: '',
    icon: Tags,
    group: 'inventory',
    kind: 'workspace',
    jainavOnly: true,
  },
  {
    id: 'rate-uncut',
    title: 'Rate uncut',
    short: 'Uncut rates',
    description: '',
    icon: Percent,
    group: 'rates',
    kind: 'workspace',
  },
  {
    id: 'slabs',
    title: 'Slabs',
    short: 'Slabs',
    description: '',
    icon: Layers,
    group: 'rates',
    kind: 'workspace',
  },
  {
    id: 'sales-reports',
    title: 'Sales reports',
    short: 'Reports',
    description: '',
    icon: BarChart3,
    group: 'sales',
    kind: 'workspace',
  },
  {
    id: 'gst',
    title: 'GST',
    short: 'GST',
    description: '',
    icon: FileText,
    group: 'compliance',
    kind: 'workspace',
  },
  {
    id: 'e-invoice',
    title: 'E-invoice API',
    short: 'E-invoice',
    description: '',
    icon: Building2,
    group: 'compliance',
    kind: 'workspace',
  },
  {
    id: 'e-way',
    title: 'E-way bill API',
    short: 'E-way',
    description: '',
    icon: Truck,
    group: 'compliance',
    kind: 'workspace',
  },
  {
    id: 'tally',
    title: 'Tally connectivity',
    short: 'Tally',
    description: '',
    icon: Settings2,
    group: 'compliance',
    kind: 'workspace',
  },
  {
    id: 'barcoding',
    title: 'Barcoding',
    short: 'Barcodes',
    description: '',
    icon: QrCode,
    group: 'tools',
    kind: 'workspace',
  },
  {
    id: 'tag-splitting',
    title: 'Tag splitting',
    short: 'Tag split',
    description: '',
    icon: Split,
    group: 'inventory',
    kind: 'workspace',
  },
  {
    id: 'tag-lookup',
    title: 'Tag lookup',
    short: 'Tag lookup',
    description: 'Barcode history — PV, batch, estimates, bills, splits',
    icon: Search,
    group: 'inventory',
    kind: 'workspace',
  },
  {
    id: 'tag-editing',
    title: 'Tag editing',
    short: 'Edit tags',
    description: 'Scan, edit fields, save & reprint labels',
    icon: Tags,
    group: 'inventory',
    kind: 'workspace',
  },
  {
    id: 'scanner',
    title: 'QR / barcode scanner',
    short: 'Scanner',
    description: '',
    icon: ScanLine,
    group: 'tools',
    kind: 'workspace',
  },
  {
    id: 'hardware',
    title: 'Hardware',
    short: 'Printers',
    description: '',
    icon: Printer,
    group: 'tools',
    kind: 'workspace',
  },
  {
    id: 'print-formats',
    title: 'Print formats',
    short: 'Templates',
    description: 'Label PRN & bill receipt layout',
    icon: LayoutTemplate,
    group: 'tools',
    kind: 'workspace',
  },
  {
    id: 'estimate-narrations',
    title: 'Estimate narrations',
    short: 'Narrations',
    description: 'Dropdown options for estimate tracking (not on PDF)',
    icon: ClipboardCheck,
    group: 'tools',
    kind: 'settings',
    adminOnly: true,
  },
  {
    id: 'integrations',
    title: 'Integrations hub',
    short: 'APIs',
    description: '',
    icon: Settings2,
    group: 'compliance',
    kind: 'workspace',
  },
  {
    id: 'erp-users',
    title: 'ERP staff logins',
    short: 'Staff logins',
    description: 'Usernames, passwords & tab access',
    icon: UserCog,
    group: 'tools',
    kind: 'workspace',
  },
  {
    id: 'backup',
    title: 'Download backup',
    short: 'Backup',
    description: 'Save your ERP data as a JSON file on this computer',
    icon: Download,
    group: 'tools',
    kind: 'workspace',
  },
  {
    id: 'offline',
    title: 'Exhibition / offline',
    short: 'Offline',
    description: 'Work without Wi-Fi · queue bills · merge when online',
    icon: WifiOff,
    group: 'tools',
    kind: 'workspace',
  },
  {
    id: 'jainav',
    title: 'Hitesh & Jainav',
    short: 'Day close',
    description: 'Lane billing · export · purge',
    icon: Vault,
    group: 'jainav',
    kind: 'workspace',
    jainavOnly: true,
  },
  {
    id: 'jainav-bills',
    title: 'Jainav bills',
    short: 'Jainav bills',
    description: 'SCB bills · preview · PDF · Excel · filters',
    icon: FileText,
    group: 'jainav',
    kind: 'workspace',
    jainavOnly: true,
  },
  {
    id: 'jainav-estimates',
    title: 'Lane quotations',
    short: 'Lane quotes',
    description: 'Estimates billed in lane mode · search · PDF',
    icon: ClipboardList,
    group: 'jainav',
    kind: 'workspace',
    jainavOnly: true,
  },
  {
    id: 'jainav-ssr',
    title: 'Jainav SSR',
    short: 'Jainav SSR',
    description: 'Returns against SCB bills · JSR numbers',
    icon: Undo2,
    group: 'jainav',
    kind: 'workspace',
    jainavOnly: true,
  },
  {
    id: 'stock-reports',
    title: 'Stock in hand',
    short: 'Stock in hand',
    description: 'Choose metal, style, SKU · summary or detailed · PDF / Excel',
    icon: Warehouse,
    group: 'jainav',
    kind: 'workspace',
    jainavOnly: true,
  },
  {
    id: 'stock-check',
    title: 'Stock checking',
    short: 'Stock scan',
    description: 'Floor/box or style/SKU scope · scan · missing report',
    icon: ClipboardCheck,
    group: 'jainav',
    kind: 'workspace',
    jainavOnly: true,
  },
  {
    id: 'jainav-ledger',
    title: 'Jainav ledger',
    short: 'Lane ledger',
    description: 'Hitesh & Jainav bills ledger (separate from payment ledger)',
    icon: BookMarked,
    group: 'jainav',
    kind: 'workspace',
    jainavOnly: true,
  },
  {
    id: 'profits',
    title: 'Profits',
    short: 'Profits',
    description: 'Sold-piece profit vs PV rate and design cost',
    icon: Percent,
    group: 'jainav',
    kind: 'workspace',
    jainavOnly: true,
  },
]

export { ERP_QUICK_NAV_IDS } from '@/lib/erp-nav-visibility'

export const RESELLER_ERP_JAINAV_GROUP = { id: 'jainav' as const, label: 'Jainav mode' }

export const RESELLER_ERP_GROUPS: { id: ResellerErpModule['group']; label: string }[] = [
  { id: 'sales', label: 'Sales & billing' },
  { id: 'crm', label: 'Customers' },
  { id: 'inventory', label: 'Stock & ROL' },
  { id: 'rates', label: 'Rates & slabs' },
  { id: 'compliance', label: 'GST & compliance' },
  { id: 'tools', label: 'Tags & scanners' },
]

export function getResellerErpModule(id: string | undefined | null): ResellerErpModule | null {
  if (!id) return null
  const normalized = id === 'shadow' ? 'jainav' : id
  return RESELLER_ERP_MODULES.find((m) => m.id === normalized) ?? null
}

export function isJainavModule(mod: ResellerErpModule | null, navVisibility?: ErpNavVisibility | null): boolean {
  if (!mod) return false
  return moduleRequiresJainavUnlock(mod.id, navVisibility) || !!mod.jainavOnly
}

export function listErpModulesForHub(opts: {
  canAccess: (id: ResellerErpModuleId | string) => boolean
  jainavUnlocked: boolean
  /** @deprecated Use module permissions only; kept for call-site compatibility */
  isAdminOperator?: boolean
  navVisibility?: ErpNavVisibility | null
}): ResellerErpModule[] {
  return RESELLER_ERP_MODULES.filter((m) => {
    if (m.id === 'shadow') return false
    if (!opts.canAccess(m.id)) return false
    if (isJainavModule(m, opts.navVisibility) && !opts.jainavUnlocked) return false
    return true
  })
}

export function listErpQuickNavModules(opts: {
  canAccess: (id: ResellerErpModuleId | string) => boolean
  jainavUnlocked: boolean
  /** @deprecated Use module permissions only */
  isAdminOperator?: boolean
  navVisibility?: ErpNavVisibility | null
}): ResellerErpModule[] {
  const ids = new Set<string>()
  for (const m of RESELLER_ERP_MODULES) {
    if (m.id === 'shadow') continue
    if (!opts.canAccess(m.id)) continue
    if (isJainavModule(m, opts.navVisibility) && !opts.jainavUnlocked) continue
    ids.add(m.id)
  }
  return orderNavModuleIds(ids)
    .map((id) => getResellerErpModule(id))
    .filter((m): m is ResellerErpModule => !!m)
}

export function resellerErpModulePath(id: ResellerErpModuleId | string): string {
  return `${RESELLER_ERP_PATH}/${id}`
}

export function formatErpInr(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return `₹${Math.round(n).toLocaleString('en-IN')}`
}
