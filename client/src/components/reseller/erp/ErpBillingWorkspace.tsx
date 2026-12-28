'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import axios from '@/lib/axios'
import { useAuth } from '@/hooks/useAuth'
import { useErpOperator } from '@/context/ErpOperatorContext'
import { useErpSlabSettings } from '@/hooks/useErpSlabSettings'
import { billingSlabOptions, isSlabRelatedFieldKey, slabLabel, slabRelatedFieldLabel } from '@/lib/erp-slab-settings'
import { matchCustomerSlab, type CustomerSlabRow } from '@/lib/erp-customer-slab'
import {
  isManualMetalLockedLine,
  lockedManualMetalType,
  mergeDesignMasterIntoBillLine,
  type DesignMasterDefaults,
} from '@/lib/erp-design-master-line'
import { type WholesaleUserFields } from '@/lib/customer-tier'
import {
  applyInvoiceItemMrpMode,
  shouldUseWeightSilverNotMrp,
  applyPiecePricedLineCalc,
  applyBillingSlabToLine,
  applyPieceSlabToLine,
  computeLineBreakdown,
  erpLineBillPieceCount,
  displayRatesToPerGram,
  isPiecePricedBillLine,
  isSilverGiftStockLine,
  isWeightBasedSilverGiftLine,
  lineHasPieceSlabFields,
  parseRateSlabFromNotes,
  parseSlabSettingsFromUser,
  perGramToDisplayRates,
  resolveErpSilverMetalRatePerG,
  type ErpRateSlab,
  erpSlabUsesWholesaleMetal,
  erpLineDisplayPcs,
  isOpenEstimateBillType,
  erpLineTagPcs,
  isWholesalePieceSlab,
  mcSlabFieldForBillingSlab,
} from '@/lib/erp-billing-pricing'
import {
  applyErpLineMcDisplayFromBreakdown,
  billingMcDisplay,
  billingMcDiscountHint,
  billingWastageDisplay,
  computeBillingDiscountSummary,
  isGoldSlabRLine,
  resolveErpBillTotalInr,
} from '@/lib/erp-billing-display'
import { erpCatalogMcPerUnit, erpEffectiveMcPerUnit } from '@/lib/erp-mc-slab-effective'
import { normalizeErpBillMetalType, withNormalizedErpMetalType } from '@/lib/erp-bill-metal-type'
import { cachedGet } from '@/lib/api-get-cache'
import { useBarcodeWedgeAutoSubmit } from '@/lib/erp-barcode-wedge'
import {
  applyRatesUnfixed,
  billLinesRatesUnfixed,
  isLineRateUnfixed,
  buildErpBillSession,
  type ErpBillSession,
} from '@/lib/erp-bill-session'
import {
  formatPdfFooterWeightGm,
  pdfFooterTotalWeightGm,
  pdfFooterWeightByMetal,
} from '@/lib/erp-quote-pdf-weight'
import {
  combinedEstimateLabel,
  mergeEstimateLines,
  validateEstimatesForCombinedBilling,
} from '@/lib/erp-combine-estimates'
import {
  collectRunningTagBarcodeKeys,
  isRunningTagLineBarcode,
  type RunningTagsByKind,
} from '@/lib/erp-running-tag-barcode'
import {
  hasValidGstin,
  previewLedgerLane,
  shouldRouteSaleToShadow,
  type ErpPaymentMethod,
} from '@/lib/erp-ledger-routing'
import { deriveEstimateStatus } from '@/lib/erp-estimate-status'
import { formatErpDateDdMmYyyy, toIsoDateInput } from '@/lib/erp-date-format'
import { formatErpInr, resellerErpModulePath } from '@/lib/reseller-erp-modules'
import { compactErpDocNumber, erpDocNumbersMatch } from '@/lib/app-notice'
import { ratesApiQueryForStorefront } from '@/lib/storefront-domain'
import { shareErpQuotePdf } from '@/components/reseller/erp/ErpQuotePdfShare'
import { ErpBillSavedModal, ErpLedgerBillSavedDialog, ErpSaveBillConfirmDialog } from '@/components/reseller/erp/ErpBillSavedModal'
import { ErpCameraScannerModal } from '@/components/reseller/erp/ErpCameraScannerModal'
import { useErpWorkstationSelection } from '@/components/reseller/erp/ErpWorkstationBar'
import PdfShareSheet from '@/components/shared-catalog/PdfShareSheet'
import type { PdfShareSheetPayload } from '@/lib/pdf-share'
import { buildErpSalesPdfPayload } from '@/lib/erp-sales-pdf'
import { migratePrintFormats } from '@/lib/erp-print-templates'
import { applyMinusThreePctSilverRateInput } from '@/lib/erp-silver-rate-discount'
import {
  normalizeQuoteOutputMode,
  printErpEstimateThermal,
  printErpEstimateThermalBillsBanao,
  printErpEstimateSheet,
  resolveQuoteOutputMode,
  resolveQuoteOutputModeForSlab,
  type ErpQuoteOutputMode,
} from '@/lib/erp-quote-output'
import {
  defaultHsnCode,
  defaultInvoiceItemName,
  formatSoldStockMessage,
  occupancyDialogTitle,
  type SoldBillConflict,
} from '@/lib/erp-invoice-defaults'
import {
  computeOldExchangeLineTotalInr,
  defaultOldExchangeRatePerG,
  deriveOldExchangeGrossPatch,
  isOldExchangeManualLine,
} from '@/lib/erp-old-exchange-pricing'
import {
  createManualBillLine,
  createShippingBillLine,
  erpBillLineNameDisplay,
  erpBillLineSkuDisplay,
  findInvoiceItemForCategory,
  findShippingInvoiceItem,
  isShippingStockLabel,
  findStyleForSku,
  firstManualEntryField,
  isGiftManualLine,
  resolveBillingScanShortcut,
  uniqueSkusFromCatalog,
  type DesignBillingStyle,
} from '@/lib/erp-billing-shortcuts'
import {
  catalogProductUsesMrpPricing,
  catalogProductNeedsFinishPick,
  enrichCatalogWithSkuSizeVariants,
  findCatalogProduct,
  mergeCatalogProductsForStyleSku,
  nextFieldAfterCatalogProduct,
  nextFieldAfterCatalogSize,
  findDesignOptionLabel,
  lineHasFinishPicker,
  patchLineFromCatalogProduct,
  patchLineFromCatalogSize,
  type DesignCatalogProduct,
} from '@/lib/erp-catalog-product'
import { normalizeErpBillLinesFromStorage } from '@/lib/erp-bill-line-hydration'
import { fetchGstInvoiceItems, type GstInvoiceItem, mrpInvoiceItemNames } from '@/components/reseller/erp/ErpGstInvoiceItemsPanel'
import { ErpGstinFetchField } from '@/components/reseller/erp/ErpGstinFetchField'
import { matchGstStateName } from '@/lib/erp-gstin-lookup'
import { nextBillTableField } from '@/lib/erp-billing-table-nav'
import {
  equalCollapsedColWidthPct,
  visibleCollapsedBillTableCols,
} from '@/lib/erp-billing-table-cols'
import { sumJainavMcOwedInr, sumJainavMetalOwedGm } from '@/lib/erp-jainav-settlement'
import { useJewelleryLedgerMetalEnabled } from '@/hooks/useJewelleryLedgerMetalEnabled'
import {
  computeMetalBillSummary,
  findJobWorkInvoiceItem,
  type ErpBillKind,
} from '@/lib/erp-metal-bill'
import {
  billingShowsMcSlabRColumn,
  erpLineNetWeightGm,
  isManualGridFieldVisible,
  patchMetalSlabPct,
  normalizeMetalSlabPctForUiStorage,
  readMetalSlabPct,
  type ManualBillGridField,
} from '@/lib/erp-metal-slab-field'
import {
  ERP_MC_TYPE_OPTIONS,
  isMcTypeSelected,
  normalizeMcTypeInput,
} from '@/lib/erp-mc-type-field'
import {
  deriveManualNetWeightPatch,
  isManualArticlesOrJewelleryLine,
} from '@/lib/erp-manual-as-line-pricing'
import {
  applyGiftMrpForSlabChange,
  applyGiftMrpPieceRate,
  giftMrpFixedColumnDisplay,
  giftMrpSlabPrice,
} from '@/lib/erp-gift-mrp-pricing'
import { ErpBillingStackedRow } from '@/components/reseller/erp/ErpBillingStackedRow'
import { ErpBillingSuggestField } from '@/components/reseller/erp/ErpBillingSuggestField'
import { resolveCustomerPlaceOfSupply } from '@/lib/erp-place-of-supply'
import { ErpDateInput } from '@/components/reseller/erp/ErpDateInput'
import {
  enqueueOfflineCustomer,
  enqueueOfflineDocument,
  isOfflineOrNetworkError,
  loadCachedDisplayRates,
  lookupOfflineProduct,
  exhibitionKitPrepared,
  pendingOfflineCount,
  refreshOfflineSnapshotIfStale,
  registerErpOfflineSw,
  searchOfflineCustomers,
  shouldPersistOfflineQueue,
} from '@/lib/erp-offline-store'
import {
  ErpBillingStyleSkuCell,
  styleOptionsForCatalog,
} from '@/components/reseller/erp/ErpBillingStyleSkuCell'
import {
  erpBtnGhost,
  erpBtnPrimary,
  erpCardCls,
  erpErr,
  erpInputCls,
  normalizeErpCustomerSlab,
  type ErpBill,
  type ErpBillLine,
  type ErpCustomer,
  type ErpProductHit,
} from '@/components/reseller/erp/erp-ui'
import {
  Camera,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  Plus,
  Receipt,
  Search,
  UserPlus,
  X,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

const BILLING_DRAFT_KEY = 'kc-erp-billing-draft-v1'

/** Scanned-products table body — readable like estimate PDFs; keep text-[11px] on table/inputs. */
const scannedProductsTextCls = 'font-medium text-[var(--color-jewelry-black,#111827)]'
const scannedProductsInputTextCls = 'font-medium text-[var(--color-jewelry-black,#111827)]'

type BillingDraft = {
  customerId: number | null
  customerName: string
  mobile: string
  address: string
  customerPan: string
  customerGst: string
  rateSlab: ErpRateSlab
  lines: ErpBillLine[]
  wholesaleGold: number | null
  wholesaleSilver: number | null
  goldPerG: number
  silverPerG: number
  displayRates?: unknown
  advancePaidInr: string
  collectedAmountInr: string
  cashDiscountInr: string
  paymentMethod: ErpPaymentMethod
  cashAmountInr: string
  onlineAmountInr: string
  cardAmountInr: string
  estimateNarration: string
  editingBillId?: number | null
  editingBillNumber?: string | null
  editingBillType?: string | null
  editingBillStatus?: string | null
  gstEnabled?: boolean
}

type BillTableCol = { key: string; label: string; w: string; edit?: boolean }

const TABLE_COLS: BillTableCol[] = [
  { key: 'barcode', label: 'Barcode', w: 'w-[7%]' },
  { key: 'sku', label: 'SKU', w: 'w-[6%]' },
  { key: 'style_code', label: 'Style', w: 'w-[7%]' },
  { key: 'name', label: 'Product', w: 'w-[8%]' },
  { key: 'invoice_item_name', label: 'Inv.item', w: 'w-[7%]', edit: true },
  { key: 'hsn_code', label: 'HSN', w: 'w-[4.5%]', edit: true },
  { key: 'size', label: 'Size', w: 'w-[5.5%]', edit: true },
  { key: 'weightGm', label: 'NetWt', w: 'w-[4.5%]', edit: true },
  { key: 'gross_weight', label: 'Gross', w: 'w-[4.5%]', edit: true },
  { key: 'bags', label: 'Bags', w: 'w-[3.5%]', edit: true },
  { key: 'bag_wt', label: 'BagWt', w: 'w-[4%]', edit: true },
  { key: 'metal_slab_pct', label: 'Metal%', w: 'w-[4%]', edit: true },
  { key: 'purity', label: 'Purity', w: 'w-[4%]', edit: true },
  { key: 'wastage_pct', label: 'Wast%', w: 'w-[3.5%]', edit: true },
  { key: 'ratePerGram', label: 'Rate', w: 'w-[4.5%]', edit: true },
  { key: 'mc_rate', label: 'MC', w: 'w-[4%]', edit: true },
  { key: 'mc_rate_slab_r', label: 'MC R', w: 'w-[4%]', edit: true },
  { key: 'mc_type', label: 'MCType', w: 'w-[4.5%]', edit: true },
  { key: 'qty', label: 'PCS', w: 'w-[3.5%]', edit: true },
  { key: 'box_charges', label: 'Box', w: 'w-[3.5%]', edit: true },
  { key: 'stone_charges', label: 'Finish', w: 'w-[4%]', edit: true },
  { key: 'metal_type', label: 'Metal', w: 'w-[4.5%]', edit: true },
  { key: 'fixed_price', label: 'Fixed', w: 'w-[4.5%]', edit: true },
  { key: 'fixed_price_r', label: 'Fixed R', w: 'w-[4.5%]', edit: true },
  { key: 'amount', label: 'Amt', w: 'w-[6%]' },
]


const MANUAL_EXTRA_COLS: BillTableCol[] = []

const NUMERIC_EDIT_KEYS: (keyof ErpBillLine | 'metal_slab_pct')[] = [
  'weightGm',
  'oldDustStoneGm',
  'oldExchangePct',
  'gross_weight',
  'bag_wt',
  'bags',
  'metal_slab_pct',
  'purity',
  'wastage_pct',
  'ratePerGram',
  'mc_rate',
  'mc_rate_slab_r',
  'qty',
  'box_charges',
  'stone_charges',
  'fixed_price',
  'fixed_price_r',
]

function isPartialDecimalInput(v: string): boolean {
  return v === '' || v === '.' || /^-?\d*\.?\d*$/.test(v)
}

function parseNumericCellValue(v: string): number | null {
  if (v === '' || v === '.' || v === '-') return null
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : null
}

function lineMetalBucket(line: Pick<ErpBillLine, 'metal_type'>): 'GOLD' | 'SILVER' | '' {
  const s = String(line.metal_type || '').toLowerCase()
  if (s.includes('gold')) return 'GOLD'
  if (s.includes('silver')) return 'SILVER'
  return ''
}

function lineDesignLookupKey(
  line: Pick<ErpBillLine, 'style_code' | 'sku' | 'metal_type' | 'purity'>,
): string | null {
  const style = String(line.style_code || '').trim().toUpperCase()
  const sku = String(line.sku || '').trim().toUpperCase()
  if (!style || !sku) return null
  const metal = lineMetalBucket(line)
  const puritySuffix =
    metal === 'GOLD' &&
    line.purity != null &&
    Number.isFinite(Number(line.purity)) &&
    Number(line.purity) > 0
      ? `|${Number(line.purity)}`
      : ''
  return metal ? `${style}|${sku}|${metal}${puritySuffix}` : `${style}|${sku}`
}

/** Older estimate lines may lack tag_pcs — pull PCS from live stock once when the bill opens. */
async function backfillTagPcsFromStock(lines: ErpBillLine[]): Promise<ErpBillLine[] | null> {
  const need = lines.filter(
    (line) => !line.manualEntry && erpLineTagPcs(line) == null && String(line.barcode || line.code || '').trim(),
  )
  if (!need.length) return null
  let changed = false
  const byCode = new Map<string, number>()
  await Promise.all(
    need.map(async (line) => {
      const code = String(line.barcode || line.code || '').trim()
      if (!code || byCode.has(code.toLowerCase())) return
      try {
        const res = await axios.get<{ product?: ErpProductHit }>('/api/reseller/erp/products/lookup', {
          params: { code },
        })
        const pcs = Number(res.data.product?.pcs)
        if (Number.isFinite(pcs) && pcs > 0) {
          byCode.set(code.toLowerCase(), Math.floor(pcs))
        }
      } catch {
        /* piece sold or missing */
      }
    }),
  )
  const next = lines.map((line) => {
    if (erpLineTagPcs(line) != null) return line
    const code = String(line.barcode || line.code || '').trim()
    const pcs = code ? byCode.get(code.toLowerCase()) : undefined
    if (pcs == null || pcs <= 0) return line
    changed = true
    return { ...line, tag_pcs: pcs }
  })
  return changed ? next : null
}

function productToLine(p: ErpProductHit, code: string, slab: ErpRateSlab = 'R'): ErpBillLine {
  const wt = p.net_weight ?? p.gross_weight ?? null
  const metal = (p.metal_type || 'silver').toLowerCase()
  const listMrp = Number(p.fixed_price ?? 0) || 0
  const weightGm = wt != null ? Number(wt) : null
  const isFixedGift =
    listMrp > 0 &&
    (!weightGm || weightGm <= 0) &&
    (metal.startsWith('gift') || metal.includes('gifting') || metal === 'gift items')
  const shippingStock = isShippingStockLabel(p.product_name || p.name, p.sku)
  const base: ErpBillLine = {
    name: p.product_name || p.name || code,
    code,
    barcode: p.barcode || code,
    sku: p.sku || undefined,
    style_code: p.style_code || undefined,
    size: p.size ?? null,
    /** One stock tag scan = one bill line (tag PCS is label-only, not bill qty). */
    qty: shippingStock ? 0 : 1,
    tag_pcs: (() => {
      const n = Number(p.pcs)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    originalWeightGm: wt,
    weightGm: wt,
    gross_weight: p.gross_weight ?? null,
    bag_wt: p.bag_wt ?? null,
    bags: p.bags ?? null,
    purity: p.purity ?? (metal.includes('silver') ? 925 : null),
    wastage_pct: p.wastage_pct ?? null,
    ratePerGram: null,
    mc_rate: p.mc_rate ?? null,
    mc_rate_catalog: p.mc_rate ?? null,
    mc_type: p.mc_type ?? null,
    mc_rate_slab_r: p.mc_rate_slab_r ?? null,
    mc_rate_slab_r1: p.mc_rate_slab_r1 ?? null,
    mc_rate_slab_w: p.mc_rate_slab_w ?? null,
    mc_rate_slab_f: p.mc_rate_slab_f ?? null,
    metal_slab_r_pct: normalizeMetalSlabPctForUiStorage(p.metal_slab_r_pct) ?? null,
    metal_slab_r1_pct: normalizeMetalSlabPctForUiStorage(p.metal_slab_r1_pct) ?? null,
    metal_slab_w_pct: normalizeMetalSlabPctForUiStorage(p.metal_slab_w_pct) ?? null,
    metal_slab_f_pct: normalizeMetalSlabPctForUiStorage(p.metal_slab_f_pct) ?? null,
    box_charges: p.box_charges ?? 0,
    stone_charges: p.stone_charges ?? 0,
    stone_wt: p.stone_wt ?? null,
    metal_type: normalizeErpBillMetalType({
      metal_type: p.metal_type || 'silver',
      invoice_item_name:
        (p as ErpProductHit & { invoice_item_name?: string }).invoice_item_name
        || defaultInvoiceItemName(metal, p.product_name || p.name),
    }),
    item_code: p.item_code ?? undefined,
    imageUrl: p.image_url ?? null,
    fixed_price: p.fixed_price ?? null,
    mrpListPrice: isFixedGift ? listMrp : null,
    mrpMode: isFixedGift && !shippingStock ? true : shippingStock ? false : undefined,
    manualCategory: shippingStock ? 'shipping' : undefined,
    stock_piece_id: p.id,
    availability: null,
    lineTotalInr: null,
    invoice_item_name: (p as ErpProductHit & { invoice_item_name?: string }).invoice_item_name
      || defaultInvoiceItemName(metal, p.product_name || p.name),
    hsn_code: (p as ErpProductHit & { hsn_code?: string }).hsn_code || defaultHsnCode(metal),
  }
  return applyBillingSlabToLine(applyPieceSlabToLine(base, slab), slab)
}

function loadDraft(): Partial<BillingDraft> | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(BILLING_DRAFT_KEY)
    return raw ? (JSON.parse(raw) as Partial<BillingDraft>) : null
  } catch {
    return null
  }
}

function saveDraft(draft: BillingDraft) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(BILLING_DRAFT_KEY, JSON.stringify(draft))
  } catch {
    /* ignore */
  }
}

function clearDraftStorage() {
  if (typeof window === 'undefined') return
  localStorage.removeItem(BILLING_DRAFT_KEY)
}

export function ErpBillingWorkspace() {
  const auth = useAuth()
  const { shadowUnlocked, operator, canSaveBill } = useErpOperator()
  const router = useRouter()
  const searchParams = useSearchParams()
  const editIdParam = searchParams.get('edit')
  const combineParam = searchParams.get('combine')
  const brandLabel = useMemo(() => {
    const name = auth.user && (auth.user as WholesaleUserFields).business_name
    return typeof name === 'string' && name.trim() ? name.trim() : 'Our store'
  }, [auth.user])

  const slabSettings = useMemo(
    () =>
      parseSlabSettingsFromUser(
        auth.user && (auth.user as WholesaleUserFields).reseller_slab_settings,
      ),
    [auth.user],
  )
  const { settings: shopSlabSettings } = useErpSlabSettings()
  const { enabled: metalLedgerOn } = useJewelleryLedgerMetalEnabled()
  const slabSelectOptions = useMemo(() => billingSlabOptions(shopSlabSettings), [shopSlabSettings])
  const [customerSlabs, setCustomerSlabs] = useState<CustomerSlabRow[]>([])
  const [designDefaultsMap, setDesignDefaultsMap] = useState<Record<string, DesignMasterDefaults>>({})
  const slabPricingRefreshRef = useRef<{
    customerId: number | null
    rateSlab: ErpRateSlab
    customerSlabsRef: CustomerSlabRow[] | null
  }>({ customerId: null, rateSlab: 'R', customerSlabsRef: null })

  const [customers, setCustomers] = useState<ErpCustomer[]>([])
  const [customerQ, setCustomerQ] = useState('')
  const [customerId, setCustomerId] = useState<number | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [mobile, setMobile] = useState('')
  const [address, setAddress] = useState('')
  const [customerPan, setCustomerPan] = useState('')
  const [customerGst, setCustomerGst] = useState('')
  const [placeOfSupply, setPlaceOfSupply] = useState('')
  const [defaultPlaceOfSupply, setDefaultPlaceOfSupply] = useState('')
  const [rateSlab, setRateSlab] = useState<ErpRateSlab>('R')
  const [lines, setLines] = useState<ErpBillLine[]>([])
  const [runningTags, setRunningTags] = useState<RunningTagsByKind>({
    jewellery: null,
    articles: null,
    gold_jewellery: null,
    gold_articles: null,
  })
  const slabREnabled = shopSlabSettings.enabled_keys.includes('R')
  const runningTagBarcodeKeys = useMemo(
    () => collectRunningTagBarcodeKeys(runningTags),
    [runningTags],
  )
  const [displayRates, setDisplayRates] = useState<unknown>([])
  const [goldPerG, setGoldPerG] = useState(0)
  const [silverPerG, setSilverPerG] = useState(0)
  const [wholesaleGold, setWholesaleGold] = useState<number | null>(null)
  const [wholesaleSilver, setWholesaleSilver] = useState<number | null>(null)
  const [showRateEdit, setShowRateEdit] = useState(false)
  const [showWholesaleModal, setShowWholesaleModal] = useState(false)
  const [pendingSlab, setPendingSlab] = useState<ErpRateSlab | null>(null)
  const [editGold, setEditGold] = useState('')
  const [editSilver, setEditSilver] = useState('')
  const [modalWhGold, setModalWhGold] = useState('')
  const [modalWhSilver, setModalWhSilver] = useState('')
  const [scanCode, setScanCode] = useState('')
  const [estimateNoInput, setEstimateNoInput] = useState('')
  const [estimateLookupBusy, setEstimateLookupBusy] = useState(false)
  const [scanBusy, setScanBusy] = useState(false)
  const [offlineMode, setOfflineMode] = useState(false)
  const [offlinePending, setOfflinePending] = useState(0)
  const [exhibitionKitOnDevice, setExhibitionKitOnDevice] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [saveBusy, setSaveBusy] = useState(false)
  const [customerSaveBusy, setCustomerSaveBusy] = useState(false)
  const [customerMoreOpen, setCustomerMoreOpen] = useState(false)
  const [customerBirthdate, setCustomerBirthdate] = useState('')
  const [customerAnniversary, setCustomerAnniversary] = useState('')
  const [customerNotes, setCustomerNotes] = useState('')
  const [hydrated, setHydrated] = useState(false)
  const [editingBillId, setEditingBillId] = useState<number | null>(null)
  const [editingBillNumber, setEditingBillNumber] = useState<string | null>(null)
  const [editingBillType, setEditingBillType] = useState<string | null>(null)
  const [editingBillStatus, setEditingBillStatus] = useState<string | null>(null)
  const [billedSaleBillId, setBilledSaleBillId] = useState<number | null>(null)
  const [billedSaleBillNumber, setBilledSaleBillNumber] = useState<string | null>(null)
  const [advancePaidInr, setAdvancePaidInr] = useState('')
  const [collectedAmountInr, setCollectedAmountInr] = useState('')
  const [cashDiscountInr, setCashDiscountInr] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<ErpPaymentMethod>('bank')
  const [cashAmountInr, setCashAmountInr] = useState('')
  const [onlineAmountInr, setOnlineAmountInr] = useState('')
  const [cardAmountInr, setCardAmountInr] = useState('')
  const [estimateNarration, setEstimateNarration] = useState('')
  const [narrationRequired, setNarrationRequired] = useState(true)
  const [narrationOptions, setNarrationOptions] = useState<string[]>([])
  const [selectedCustomer, setSelectedCustomer] = useState<ErpCustomer | null>(null)
  const [customerPickIdx, setCustomerPickIdx] = useState(-1)
  /** Barcode (lowercase) highlighted after a duplicate scan — not row index (indices shift on delete). */
  const [duplicateHighlightBarcode, setDuplicateHighlightBarcode] = useState<string | null>(null)
  const [duplicateScanMsg, setDuplicateScanMsg] = useState<string | null>(null)
  const [scanErrorMsg, setScanErrorMsg] = useState<string | null>(null)
  const [pdfShareOpen, setPdfShareOpen] = useState(false)
  const [pdfSharePayload, setPdfSharePayload] = useState<PdfShareSheetPayload | null>(null)
  const [saveConfirmOpen, setSaveConfirmOpen] = useState(false)
  const [savedBillOpen, setSavedBillOpen] = useState(false)
  const [savedBill, setSavedBill] = useState<ErpBill | null>(null)
  const [savedPdfPayload, setSavedPdfPayload] = useState<PdfShareSheetPayload | null>(null)
  const [ledgerSavedOpen, setLedgerSavedOpen] = useState(false)
  const [ledgerSavedMeta, setLedgerSavedMeta] = useState<{
    billNumber: string
    lane: 'hitesh' | 'jainav'
  } | null>(null)
  const [soldStockOpen, setSoldStockOpen] = useState(false)
  const [soldStockMessage, setSoldStockMessage] = useState('')
  const [soldStockTitle, setSoldStockTitle] = useState('Stock already sold')
  const scanRef = useRef<HTMLInputElement>(null)
  const modalWhSilverRef = useRef<HTMLInputElement>(null)
  const rateEditSilverRef = useRef<HTMLInputElement>(null)
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([])
  const duplicateBannerRef = useRef<HTMLDivElement>(null)
  const billLoadGen = useRef(0)
  const suppressEditLoadRef = useRef(false)
  /** Prevents re-fetching the same estimate when slab/rates recalc changes loadBillForEdit identity. */
  const loadedEditBillRef = useRef<number | null>(null)
  const loadedCombineRef = useRef<string | null>(null)
  const loadBillForEditRef = useRef<(id: number) => Promise<void>>(async () => {})
  const skipRatesRecalcRef = useRef(false)
  const [combinedSourceEstimateIds, setCombinedSourceEstimateIds] = useState<number[]>([])
  const [combinedEstimateNumbers, setCombinedEstimateNumbers] = useState<string>('')
  const [workstation] = useErpWorkstationSelection()
  const [shopQuoteOutputMode, setShopQuoteOutputMode] = useState<ErpQuoteOutputMode>('pdf')
  const [goldSlabRShowMc, setGoldSlabRShowMc] = useState(true)
  const [minusThreePctSilver, setMinusThreePctSilver] = useState(false)
  const [gstEnabled, setGstEnabled] = useState(true)
  const [pdfLayoutMode, setPdfLayoutMode] = useState<'detailed' | 'summary'>('detailed')
  const [quoteOutputOverride, setQuoteOutputOverride] = useState<ErpQuoteOutputMode | null>(null)
  const [quoteMenuOpen, setQuoteMenuOpen] = useState(false)
  const [gstInvoiceItems, setGstInvoiceItems] = useState<GstInvoiceItem[]>([])
  const [billingCatalogs, setBillingCatalogs] = useState<Record<string, DesignBillingStyle[]>>({})
  const [manualFocus, setManualFocus] = useState<{ lineKey: string; field: ManualBillGridField } | null>(null)
  const [manualEditingCell, setManualEditingCell] = useState<string | null>(null)
  const [cellDrafts, setCellDrafts] = useState<Record<string, string>>({})
  const cellDraftsRef = useRef<Record<string, string>>({})
  cellDraftsRef.current = cellDrafts
  const manualCellRefs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({})

  const quoteOutputMode = useMemo(() => {
    let mode = resolveQuoteOutputModeForSlab(
      rateSlab,
      workstation.quoteOutputMode,
      shopQuoteOutputMode,
      quoteOutputOverride,
    )
    if (
      !slabREnabled &&
      (mode === 'epson' || mode === 'bills_banao' || mode === 'both')
    ) {
      mode = 'pdf'
    }
    return mode
  }, [rateSlab, workstation.quoteOutputMode, shopQuoteOutputMode, quoteOutputOverride, slabREnabled])

  const generateQuoteButtonLabel = useMemo(() => {
    const prefix = editingBillId ? 'Update & ' : 'Generate '
    if (quoteOutputMode === 'epson') {
      return workstation.estimatePrinterKind === 'sheet'
        ? `${prefix}Epson sheet estimate`
        : `${prefix}Epson estimate`
    }
    if (quoteOutputMode === 'bills_banao') return `${prefix}Bills Banao estimate`
    if (quoteOutputMode === 'both') {
      return workstation.estimatePrinterKind === 'sheet'
        ? `${prefix}quote (PDF + sheet)`
        : `${prefix}quote (PDF + Epson)`
    }
    return `${prefix}PDF estimate`
  }, [editingBillId, quoteOutputMode, workstation.estimatePrinterKind])

  const tableCols = useMemo(
    () =>
      TABLE_COLS.filter(
        (c) =>
          (c.key !== 'mc_rate_slab_r' || (slabREnabled && billingShowsMcSlabRColumn(rateSlab))) &&
          (c.key !== 'mc_rate_slab_r1' || shopSlabSettings.enabled_keys.includes('R1')) &&
          (c.key !== 'mc_rate_slab_w' || shopSlabSettings.enabled_keys.includes('W')) &&
          (c.key !== 'mc_rate_slab_f' || shopSlabSettings.enabled_keys.includes('F')) &&
          (c.key !== 'fixed_price_r' || slabREnabled),
      ).map((c) =>
        isSlabRelatedFieldKey(c.key)
          ? { ...c, label: slabRelatedFieldLabel(c.key, shopSlabSettings.labels) }
          : c,
      ),
    [rateSlab, shopSlabSettings.labels, slabREnabled, shopSlabSettings.enabled_keys],
  )

  useEffect(() => {
    void fetchGstInvoiceItems().then(setGstInvoiceItems)
  }, [])

  const defaultBillingSlab = slabSelectOptions[0]?.value ?? 'R1'

  useEffect(() => {
    const allowed = new Set(slabSelectOptions.map((o) => o.value))
    if (allowed.size && !allowed.has(rateSlab)) {
      setRateSlab(defaultBillingSlab)
    }
  }, [slabSelectOptions, rateSlab, defaultBillingSlab])

  useEffect(() => {
    void axios
      .get<{ tags?: RunningTagsByKind }>('/api/reseller/erp/running-tags')
      .then((res) => {
        const t = res.data.tags || {}
        const pick = (row?: { barcode?: string | null } | null) =>
          row?.barcode ? { barcode: String(row.barcode) } : null
        setRunningTags({
          jewellery: pick(t.jewellery),
          articles: pick(t.articles),
          gold_jewellery: pick(t.gold_jewellery),
          gold_articles: pick(t.gold_articles),
        })
      })
      .catch(() => {
        setRunningTags({ jewellery: null, articles: null, gold_jewellery: null, gold_articles: null })
      })
  }, [])

  useEffect(() => {
    void registerErpOfflineSw()
    void refreshOfflineSnapshotIfStale()
    const refreshPending = () => {
      void (async () => {
        const [pending, kit] = await Promise.all([pendingOfflineCount(), exhibitionKitPrepared()])
        setOfflinePending(pending)
        setExhibitionKitOnDevice(kit)
      })()
    }
    refreshPending()
    const on = () => {
      setOfflineMode(false)
      refreshPending()
    }
    const off = () => setOfflineMode(true)
    setOfflineMode(typeof navigator !== 'undefined' && navigator.onLine === false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])

  useEffect(() => {
    if (!manualFocus) return
    const refKey = `${manualFocus.lineKey}-${String(manualFocus.field)}`
    const t = window.setTimeout(() => manualCellRefs.current[refKey]?.focus(), 40)
    return () => window.clearTimeout(t)
  }, [manualFocus])

  const loadBillingCatalog = useCallback(
    async (invoiceItemName: string, metalHint?: string | null) => {
      const res = await axios.get<{ styles: DesignBillingStyle[] }>(
        '/api/reseller/erp/design-master/billing-catalog',
        {
          params: {
            invoice_item: invoiceItemName,
            ...(metalHint ? { jewellery_metal: metalHint } : {}),
          },
        },
      )
      return res.data.styles || []
    },
    [],
  )

  const focusManualCell = useCallback((lineKey: string, field: ManualBillGridField) => {
    setManualFocus({ lineKey, field })
  }, [])

  const recalcLine = useCallback(
    (
      line: ErpBillLine,
      opts?: {
        slab?: ErpRateSlab
        rates?: unknown
        goldPerG?: number
        silverPerG?: number
        goldSlabRShowMc?: boolean
        wholesaleGold?: number | null
        wholesaleSilver?: number | null
        gstEnabled?: boolean
      },
    ): ErpBillLine => {
      const gstOn = opts?.gstEnabled ?? gstEnabled
      const baseLine = shouldUseWeightSilverNotMrp(line)
        ? { ...line, mrpMode: false, mrpListPrice: null, unitInr: null }
        : line
      if (isOldExchangeManualLine(baseLine)) {
        const slab = opts?.slab ?? rateSlab
        const s = opts?.silverPerG ?? silverPerG
        const grossPatch = deriveOldExchangeGrossPatch(line, {})
        let next: ErpBillLine = { ...line, ...grossPatch }
        if (!next.rateLocked) {
          next = {
            ...next,
            ratePerGram: defaultOldExchangeRatePerG(s, slab, slabSettings),
          }
        }
        return {
          ...next,
          qty: 1,
          lineTotalInr: computeOldExchangeLineTotalInr(next),
        }
      }
      if (isPiecePricedBillLine(baseLine)) {
        const slab = opts?.slab ?? rateSlab
        const withMrp = applyGiftMrpPieceRate(baseLine, slab, slabSettings)
        const priced = { ...withMrp, ...applyPiecePricedLineCalc(withMrp, gstOn) }
        if (
          priced.manualCategory === 'gift' ||
          priced.manualCategory === 'shipping' ||
          priced.mrpMode
        ) {
          return { ...priced, ratePerGram: null, metal_type: null }
        }
        return priced
      }
      const slab = opts?.slab ?? rateSlab
      const rates = opts?.rates ?? displayRates
      const g = opts?.goldPerG ?? goldPerG
      const s = opts?.silverPerG ?? silverPerG
      const mcMode = opts?.goldSlabRShowMc ?? goldSlabRShowMc
      const whGold = opts?.wholesaleGold !== undefined ? opts.wholesaleGold : wholesaleGold
      const whSilver = opts?.wholesaleSilver !== undefined ? opts.wholesaleSilver : wholesaleSilver
      const withOriginal = withNormalizedErpMetalType({
        ...baseLine,
        originalWeightGm: baseLine.originalWeightGm ?? baseLine.weightGm,
      })
      const skipPieceSlabWeight =
        isWeightBasedSilverGiftLine(withOriginal) || isSilverGiftStockLine(withOriginal)
      const slabLine = skipPieceSlabWeight
        ? withOriginal
        : applyPieceSlabToLine(withOriginal, slab)
      const bd = computeLineBreakdown(
        slabLine,
        rates,
        slab,
        slabSettings,
        whGold,
        whSilver,
        g,
        s,
        mcMode,
        { gstEnabled: gstOn },
      )
      const next: ErpBillLine = {
        ...slabLine,
        mc_rate: withOriginal.mc_rate,
        mc_rate_slab_r: withOriginal.mc_rate_slab_r,
        mc_rate_slab_r1: withOriginal.mc_rate_slab_r1,
        mc_rate_slab_w: withOriginal.mc_rate_slab_w,
        mc_rate_slab_f: withOriginal.mc_rate_slab_f,
        lineTotalInr: bd.total,
        originalWeightGm: withOriginal.originalWeightGm,
      }
      const isGoldSlabR =
        slab === 'R' && String(line.metal_type || '').toLowerCase().startsWith('gold')
      if (isGoldSlabR) {
        next.displayWastagePct = line.wastage_pct ?? bd.wastage_pct ?? null
        if (mcMode !== false && bd.mc > 0) {
          Object.assign(next, applyErpLineMcDisplayFromBreakdown(line, bd, slab))
          next.displayMcInr = bd.mc
          next.displayMcBeforeDiscount =
            bd.mc_before_discount != null && bd.mc_before_discount > bd.mc
              ? bd.mc_before_discount
              : null
          next.displayMcDiscountPct = bd.mc_discount_pct ?? null
        } else {
          next.displayMcInr = bd.mc > 0 ? bd.mc : null
          next.displayMcBeforeDiscount =
            bd.mc_before_discount != null && bd.mc_before_discount > bd.mc
              ? bd.mc_before_discount
              : null
          next.displayMcDiscountPct = bd.mc_discount_pct ?? null
        }
      } else if (
        slab === 'R' &&
        String(line.metal_type || '').toLowerCase().startsWith('silver') &&
        !line.mrpMode
      ) {
        const qty = Math.max(1, Number(line.qty) || 1)
        const wt = Number(line.weightGm ?? line.originalWeightGm ?? 0) || 0
        const mcType = String(line.mc_type || '').toUpperCase()
        const perPiece = mcType.includes('/PC') || mcType.includes('PER PC')
        if (bd.mc > 0) {
          Object.assign(next, applyErpLineMcDisplayFromBreakdown(line, bd, slab))
        } else if (bd.mc_before_discount != null && bd.mc_before_discount > bd.mc) {
          next.displayMcBeforeDiscount = Math.round(bd.mc_before_discount)
          next.displayMcInr = Math.round(bd.mc)
          next.displayMcDiscountPct = bd.mc_discount_pct ?? null
        } else {
          const catalogRate = Number(line.mc_rate_catalog)
          const netWt =
            erpLineNetWeightGm(line, slab) || Number(line.originalWeightGm ?? line.weightGm ?? wt) || 0
          const usePieceSlab =
            lineHasPieceSlabFields(line) &&
            catalogRate > 0 &&
            netWt > 0 &&
            !perPiece
          if (usePieceSlab) {
            const stdMc = Math.round(catalogRate * netWt)
            const appliedMc = Math.round(Number(bd.mc) || 0)
            if (stdMc > appliedMc) {
              next.displayMcBeforeDiscount = stdMc
              next.displayMcInr = appliedMc
            } else {
              next.displayMcBeforeDiscount = null
              next.displayMcInr = null
            }
          } else {
            next.displayMcBeforeDiscount = null
            next.displayMcInr = null
          }
          next.displayMcDiscountPct = null
        }
        next.displayWastagePct = null
      } else {
        next.displayWastagePct = null
        if (bd.mc > 0) {
          Object.assign(next, applyErpLineMcDisplayFromBreakdown(line, bd, slab))
        } else {
          next.displayMcInr = null
          next.displayMcRatePerUnit = null
          next.displayMcBeforeDiscount = null
          next.displayMcDiscountPct = null
        }
      }
      const silverMetal = String(line.metal_type || '').toLowerCase().startsWith('silver')
      const silverOffset =
        slab === 'R' ? Math.max(0, Number(slabSettings.slab_r?.silver_rate_offset_per_g) || 0) : 0
      if (line.manualCategory === 'gift' && !isWeightBasedSilverGiftLine(line)) {
        next.ratePerGram = null
        next.metal_type = null
      } else if (
        silverMetal &&
        slab === 'R' &&
        silverOffset > 0 &&
        !(metalLedgerOn && isLineRateUnfixed(line))
      ) {
        next.ratePerGram = resolveErpSilverMetalRatePerG(slab, s, wholesaleSilver, silverOffset)
      } else if (!line.rateLocked && !(metalLedgerOn && isLineRateUnfixed(line))) {
        const pinned = Number(line.ratePerGram)
        const lineFixed = pinned > 0
        if (lineFixed) {
          next.ratePerGram = Math.round(pinned * 100) / 100
        } else {
          const r = bd.rate_per_gram
          next.ratePerGram =
            r != null && Number.isFinite(r) ? Math.round(r * 100) / 100 : null
        }
      }
      if (shouldUseWeightSilverNotMrp(line)) {
        next.mrpMode = false
      }
      if (metalLedgerOn && isLineRateUnfixed(line)) {
        const mcOnly = Math.round(bd.mc || 0)
        next.ratePerGram = null
        next.lineTotalInr = mcOnly > 0 ? mcOnly : null
      }
      return next
    },
    [
      displayRates,
      rateSlab,
      slabSettings,
      wholesaleGold,
      wholesaleSilver,
      goldPerG,
      silverPerG,
      goldSlabRShowMc,
      gstEnabled,
      metalLedgerOn,
    ],
  )

  const transitionLinesForSlab = useCallback(
    (
      list: ErpBillLine[],
      nextSlab: ErpRateSlab,
      ratesOverride?: unknown,
      goldOverride?: number,
      silverOverride?: number,
    ): ErpBillLine[] =>
      list.map((line) => {
        const withGift = applyGiftMrpForSlabChange(line, nextSlab, slabSettings)
        const slabAligned = applyBillingSlabToLine(withGift, nextSlab)
        const keepFixedRates = Number(line.ratePerGram) > 0 && !line.rateLocked
        const cleared: ErpBillLine = keepFixedRates
          ? { ...slabAligned, rateLocked: false, ratePerGram: line.ratePerGram }
          : line.rateLocked
            ? slabAligned
            : {
                ...slabAligned,
                rateLocked: false,
                ratePerGram: null,
                displayMcInr: null,
                displayWastagePct: null,
                displayMcBeforeDiscount: null,
                displayMcDiscountPct: null,
              }
        return recalcLine(cleared, {
          slab: nextSlab,
          rates: ratesOverride,
          goldPerG: goldOverride,
          silverPerG: silverOverride,
        })
      }),
    [recalcLine, slabSettings],
  )

  const recalcAll = useCallback(
    (list: ErpBillLine[]) => list.map((line) => recalcLine(line)),
    [recalcLine],
  )

  const loadDisplayRates = useCallback(async () => {
    const url = `/api/rates/display${ratesApiQueryForStorefront()}`
    try {
      const res = await cachedGet(url, () => axios.get<{ rates?: unknown }>(url))
      const rates = res.data.rates ?? res.data
      setDisplayRates(rates)
      const pg = displayRatesToPerGram(rates)
      setGoldPerG(pg.gold)
      setSilverPerG(pg.silver)
      setEditGold(String(pg.gold || ''))
      setEditSilver(String(pg.silver || ''))
      return rates
    } catch (e) {
      if (isOfflineOrNetworkError(e)) {
        const cached = await loadCachedDisplayRates()
        if (cached) {
          setDisplayRates(cached)
          const pg = displayRatesToPerGram(cached)
          setGoldPerG(pg.gold)
          setSilverPerG(pg.silver)
          setEditGold(String(pg.gold || ''))
          setEditSilver(String(pg.silver || ''))
          return cached
        }
      }
      throw e
    }
  }, [])

  useEffect(() => {
    void loadDisplayRates()
    void axios
      .get<{ settings?: { printFormats?: unknown; gst?: { placeOfSupply?: string } } }>(
        '/api/reseller/erp/settings',
      )
      .then((res) => {
        const pf = migratePrintFormats(
          res.data.settings?.printFormats as Parameters<typeof migratePrintFormats>[0],
        )
        setShopQuoteOutputMode(normalizeQuoteOutputMode(pf.defaultQuoteOutputMode))
        setGoldSlabRShowMc(pf.goldSlabRShowMc !== false)
        setMinusThreePctSilver(pf.minusThreePctSilverRate === true)
        const pos = String(res.data.settings?.gst?.placeOfSupply || '').trim()
        if (pos) {
          setDefaultPlaceOfSupply(pos)
          setPlaceOfSupply((cur) => cur || pos)
        }
      })
      .catch(() => {})
  }, [loadDisplayRates])

  useEffect(() => {
    if (duplicateScanMsg || scanErrorMsg) duplicateBannerRef.current?.focus()
  }, [duplicateScanMsg, scanErrorMsg])

  useEffect(() => {
    axios
      .get<{ enabled: boolean; options: { label: string }[] }>('/api/reseller/erp/estimate-narrations')
      .then((res) => {
        setNarrationRequired(res.data.enabled !== false)
        setNarrationOptions((res.data.options || []).map((o) => o.label))
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    const d = loadDraft()
    if (d && !editIdParam) {
      if (d.customerId != null) setCustomerId(d.customerId)
      if (d.customerName) setCustomerName(d.customerName)
      if (d.mobile) setMobile(d.mobile)
      if (d.address) setAddress(d.address)
      if (d.customerPan) setCustomerPan(d.customerPan)
      if (d.customerGst) setCustomerGst(d.customerGst)
      if (d.rateSlab) setRateSlab(d.rateSlab)
      if (d.lines?.length) setLines(d.lines)
      if (d.wholesaleGold != null) setWholesaleGold(d.wholesaleGold)
      if (d.wholesaleSilver != null) setWholesaleSilver(d.wholesaleSilver)
      if (d.goldPerG) setGoldPerG(d.goldPerG)
      if (d.silverPerG) setSilverPerG(d.silverPerG)
      if (d.displayRates) setDisplayRates(d.displayRates)
      if (d.advancePaidInr != null) setAdvancePaidInr(d.advancePaidInr)
      if (d.collectedAmountInr != null) setCollectedAmountInr(d.collectedAmountInr)
      if (d.cashDiscountInr != null) setCashDiscountInr(d.cashDiscountInr)
      if (d.paymentMethod) setPaymentMethod(d.paymentMethod)
      if (d.cashAmountInr != null) setCashAmountInr(d.cashAmountInr)
      if (d.onlineAmountInr != null) setOnlineAmountInr(d.onlineAmountInr)
      if (d.cardAmountInr != null) setCardAmountInr(d.cardAmountInr)
      if (d.estimateNarration != null) setEstimateNarration(d.estimateNarration)
      if (d.editingBillId != null) setEditingBillId(d.editingBillId)
      if (d.editingBillNumber) setEditingBillNumber(d.editingBillNumber)
      if (d.editingBillType) {
        setEditingBillType(String(d.editingBillType).trim().toLowerCase())
      }
      if (d.editingBillStatus) setEditingBillStatus(d.editingBillStatus)
      if (d.gstEnabled != null) setGstEnabled(d.gstEnabled !== false)
    }
    setHydrated(true)
  }, [editIdParam])

  const loadBillForEdit = useCallback(
    async (id: number) => {
      const gen = billLoadGen.current
      const res = await cachedGet(`/api/reseller/erp/bills/${id}`, () =>
        axios.get<{ bill: ErpBill }>(`/api/reseller/erp/bills/${id}`),
        5000,
      )
      if (gen !== billLoadGen.current || suppressEditLoadRef.current) return
      const bill = res.data.bill
      const billType = String(bill.bill_type || '').toLowerCase()
      const session = (bill.session || {}) as ErpBillSession
      const restoredSlab =
        session.rateSlab || parseRateSlabFromNotes(bill.notes) || 'R'
      setEditingBillId(bill.id)
      setEditingBillNumber(bill.bill_number)
      setEditingBillType(billType || null)
      setEditingBillStatus(bill.status || 'draft')
      setCustomerId(bill.customer_id ?? null)
      setCustomerName(bill.customer_name || '')
      setMobile(session.mobile || '')
      setAddress(session.address || '')
      setCustomerPan(session.pan || '')
      setCustomerGst(session.customerGst || '')
      setPlaceOfSupply(session.placeOfSupply || defaultPlaceOfSupply || '')
      setRateSlab(restoredSlab)
      if (session.wholesaleGold != null) setWholesaleGold(session.wholesaleGold)
      if (session.wholesaleSilver != null) setWholesaleSilver(session.wholesaleSilver)
      if (session.goldPerG) {
        setGoldPerG(session.goldPerG)
        setSilverPerG(session.silverPerG ?? 0)
      }
      if (session.displayRates) setDisplayRates(session.displayRates)
      else if (session.goldPerG) {
        setDisplayRates(perGramToDisplayRates(session.goldPerG, session.silverPerG ?? 0))
      }
      setAdvancePaidInr(session.advancePaidInr ? String(session.advancePaidInr) : '')
      setCollectedAmountInr(
        session.collectedAmountInr != null ? String(session.collectedAmountInr) : '',
      )
      setPaymentMethod(session.paymentMethod || 'bank')
      setEstimateNarration(
        typeof session.estimateNarration === 'string' ? session.estimateNarration : '',
      )
      setCashAmountInr(session.cashAmountInr != null ? String(session.cashAmountInr) : '')
      setOnlineAmountInr(session.onlineAmountInr != null ? String(session.onlineAmountInr) : '')
      setCardAmountInr(session.cardAmountInr != null ? String(session.cardAmountInr) : '')
      if (session.cashDiscountInr != null && Number.isFinite(Number(session.cashDiscountInr))) {
        setCashDiscountInr(String(session.cashDiscountInr))
      } else {
        setCashDiscountInr('')
      }
      if (session.goldSlabRShowMc === false) setGoldSlabRShowMc(false)
      const restoredGstEnabled =
        (bill as { gst_enabled?: boolean }).gst_enabled !== false && session.gstEnabled !== false
      setGstEnabled(restoredGstEnabled)
      const loadedLines = normalizeErpBillLinesFromStorage(
        applyRatesUnfixed(bill.lines || [], session.ratesUnfixed),
      )
      const mcMode = session.goldSlabRShowMc === false ? false : goldSlabRShowMc
      const sessionGold = session.goldPerG ?? goldPerG
      const sessionSilver = session.silverPerG ?? silverPerG
      const sessionRates =
        session.displayRates ??
        (sessionGold > 0 ? perGramToDisplayRates(sessionGold, sessionSilver) : displayRates)
      const recalcedLines = loadedLines.map((l) =>
        recalcLine(l, {
          slab: restoredSlab,
          goldSlabRShowMc: mcMode,
          rates: sessionRates,
          goldPerG: sessionGold,
          silverPerG: sessionSilver,
          wholesaleGold: session.wholesaleGold ?? wholesaleGold,
          wholesaleSilver: session.wholesaleSilver ?? wholesaleSilver,
          gstEnabled: restoredGstEnabled,
        }),
      )
      skipRatesRecalcRef.current = true
      setLines(recalcedLines)
      queueMicrotask(() => {
        skipRatesRecalcRef.current = false
      })
      if (isOpenEstimateBillType(billType)) {
        void backfillTagPcsFromStock(recalcedLines).then((patched) => {
          if (gen !== billLoadGen.current || suppressEditLoadRef.current || !patched) return
          skipRatesRecalcRef.current = true
          setLines(patched)
          queueMicrotask(() => {
            skipRatesRecalcRef.current = false
          })
        })
      }
      const billedId =
        session.billedSaleBillId != null ? Number(session.billedSaleBillId) : null
      const billedNo =
        typeof session.billedSaleBillNumber === 'string'
          ? session.billedSaleBillNumber.trim()
          : ''
      setBilledSaleBillId(Number.isFinite(billedId) && billedId! > 0 ? billedId : null)
      setBilledSaleBillNumber(billedNo || null)
      saveDraft({
        customerId: bill.customer_id ?? null,
        customerName: bill.customer_name || '',
        mobile: session.mobile || '',
        address: session.address || '',
        customerPan: session.pan || '',
        customerGst: session.customerGst || '',
        rateSlab: restoredSlab,
        lines: recalcedLines,
        wholesaleGold: session.wholesaleGold ?? null,
        wholesaleSilver: session.wholesaleSilver ?? null,
        goldPerG: session.goldPerG ?? goldPerG,
        silverPerG: session.silverPerG ?? silverPerG,
        displayRates: session.displayRates ?? displayRates,
        advancePaidInr: session.advancePaidInr != null ? String(session.advancePaidInr) : '',
        collectedAmountInr:
          session.collectedAmountInr != null ? String(session.collectedAmountInr) : '',
        cashDiscountInr:
          session.cashDiscountInr != null && Number.isFinite(Number(session.cashDiscountInr))
            ? String(session.cashDiscountInr)
            : '',
        paymentMethod: session.paymentMethod || 'bank',
        cashAmountInr: session.cashAmountInr != null ? String(session.cashAmountInr) : '',
        onlineAmountInr: session.onlineAmountInr != null ? String(session.onlineAmountInr) : '',
        cardAmountInr: session.cardAmountInr != null ? String(session.cardAmountInr) : '',
        estimateNarration:
          typeof session.estimateNarration === 'string' ? session.estimateNarration : '',
        editingBillId: bill.id,
        editingBillNumber: bill.bill_number,
        editingBillType: billType,
        editingBillStatus: bill.status,
        gstEnabled: restoredGstEnabled,
      })
    },
    [router, recalcLine, goldPerG, silverPerG, displayRates],
  )

  loadBillForEditRef.current = loadBillForEdit

  const loadCombinedEstimates = useCallback(
    async (ids: number[]) => {
      const gen = billLoadGen.current
      const bills: ErpBill[] = []
      for (const id of ids) {
        const res = await cachedGet(`/api/reseller/erp/bills/${id}`, () =>
          axios.get<{ bill: ErpBill }>(`/api/reseller/erp/bills/${id}`),
          5000,
        )
        bills.push(res.data.bill)
      }
      if (gen !== billLoadGen.current || suppressEditLoadRef.current) return
      const validation = validateEstimatesForCombinedBilling(bills, runningTagBarcodeKeys)
      if (!validation.ok) {
        alert(validation.error || 'Cannot combine these estimations.')
        router.replace(resellerErpModulePath('estimations'))
        return
      }
      const first = bills[0]
      const session = (first.session || {}) as ErpBillSession
      const restoredSlab =
        session.rateSlab || parseRateSlabFromNotes(first.notes) || 'R'
      setCombinedSourceEstimateIds(ids)
      setCombinedEstimateNumbers(combinedEstimateLabel(bills))
      setEditingBillId(null)
      setEditingBillNumber(null)
      setEditingBillType(null)
      setEditingBillStatus(null)
      setCustomerId(first.customer_id ?? null)
      setCustomerName(first.customer_name || '')
      setMobile(session.mobile || '')
      setAddress(session.address || '')
      setCustomerPan(session.pan || '')
      setCustomerGst(session.customerGst || '')
      setPlaceOfSupply(session.placeOfSupply || defaultPlaceOfSupply || '')
      setRateSlab(restoredSlab)
      if (session.wholesaleGold != null) setWholesaleGold(session.wholesaleGold)
      if (session.wholesaleSilver != null) setWholesaleSilver(session.wholesaleSilver)
      if (session.goldPerG) {
        setGoldPerG(session.goldPerG)
        setSilverPerG(session.silverPerG ?? 0)
      }
      if (session.displayRates) setDisplayRates(session.displayRates)
      else if (session.goldPerG) {
        setDisplayRates(perGramToDisplayRates(session.goldPerG, session.silverPerG ?? 0))
      }
      setAdvancePaidInr('')
      setCollectedAmountInr('')
      setPaymentMethod(session.paymentMethod || 'bank')
      setEstimateNarration(
        typeof session.estimateNarration === 'string' ? session.estimateNarration : '',
      )
      if (session.goldSlabRShowMc === false) setGoldSlabRShowMc(false)
      const merged = mergeEstimateLines(bills)
      const mcMode = session.goldSlabRShowMc === false ? false : goldSlabRShowMc
      const recalcedLines = merged.map((l) =>
        recalcLine(l, { slab: restoredSlab, goldSlabRShowMc: mcMode }),
      )
      setLines(recalcedLines)
    },
    [router, recalcLine, goldSlabRShowMc, defaultPlaceOfSupply, runningTagBarcodeKeys],
  )

  useEffect(() => {
    if (!hydrated) return
    if (combineParam) {
      if (suppressEditLoadRef.current) return
      if (loadedCombineRef.current === combineParam) return
      const ids = combineParam
        .split(',')
        .map((s) => parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0)
      if (ids.length < 2) {
        alert('Select at least two estimations to combine.')
        router.replace(resellerErpModulePath('estimations'))
        return
      }
      loadedCombineRef.current = combineParam
      loadedEditBillRef.current = null
      void loadCombinedEstimates(ids).catch((e) => alert(erpErr(e)))
      return
    }
    loadedCombineRef.current = null
    if (!editIdParam) {
      suppressEditLoadRef.current = false
      loadedEditBillRef.current = null
      return
    }
    if (suppressEditLoadRef.current) return
    const id = parseInt(editIdParam, 10)
    if (!Number.isFinite(id)) return
    if (loadedEditBillRef.current === id) return
    loadedEditBillRef.current = id
    setCombinedSourceEstimateIds([])
    setCombinedEstimateNumbers('')
    setGstEnabled(true)
    void loadBillForEditRef.current(id).catch((e) => alert(erpErr(e)))
  }, [hydrated, editIdParam, combineParam, loadCombinedEstimates, router])

  useEffect(() => {
    if (!hydrated) return
    saveDraft({
      customerId,
      customerName,
      mobile,
      address,
      customerPan,
      customerGst,
      rateSlab,
      lines,
      wholesaleGold,
      wholesaleSilver,
      goldPerG,
      silverPerG,
      displayRates,
      advancePaidInr,
      collectedAmountInr,
      cashDiscountInr,
      paymentMethod,
      cashAmountInr,
      onlineAmountInr,
      cardAmountInr,
      estimateNarration,
      editingBillId,
      editingBillNumber,
      editingBillType,
      editingBillStatus,
      gstEnabled,
    })
  }, [hydrated, customerId, customerName, mobile, address, customerPan, customerGst, rateSlab, lines, wholesaleGold, wholesaleSilver, goldPerG, silverPerG, displayRates, advancePaidInr, collectedAmountInr, cashDiscountInr, paymentMethod, cashAmountInr, onlineAmountInr, cardAmountInr, estimateNarration, editingBillId, editingBillNumber, editingBillType, editingBillStatus, gstEnabled])

  useEffect(() => {
    if (paymentMethod !== 'mixed') return
    const parsePart = (s: string) => {
      const n = Number(String(s).replace(/[^\d.]/g, ''))
      return Number.isFinite(n) && n > 0 ? n : 0
    }
    const sum = parsePart(cashAmountInr) + parsePart(onlineAmountInr) + parsePart(cardAmountInr)
    const next = sum > 0 ? String(Math.round(sum)) : ''
    setCollectedAmountInr((prev) => (prev === next ? prev : next))
  }, [paymentMethod, cashAmountInr, onlineAmountInr, cardAmountInr])

  useEffect(() => {
    if (!hydrated || !displayRates) return
    if (skipRatesRecalcRef.current) return
    setLines((prev) => recalcAll(prev))
  }, [displayRates, rateSlab, wholesaleGold, wholesaleSilver, slabSettings, hydrated, recalcAll])

  useEffect(() => {
    if (!hydrated) return
    if (skipRatesRecalcRef.current) return
    setLines((prev) => recalcAll(prev))
  }, [gstEnabled, hydrated, recalcAll])

  const loadCustomers = useCallback(async (q: string) => {
    const params = q.trim() ? { q: q.trim() } : {}
    const cacheKey = `/api/reseller/erp/customers?${JSON.stringify(params)}`
    try {
      const res = await cachedGet(cacheKey, () =>
        axios.get<{ customers: ErpCustomer[] }>('/api/reseller/erp/customers', { params }),
        30000,
      )
      setCustomers(res.data.customers || [])
    } catch (e) {
      if (isOfflineOrNetworkError(e)) {
        setCustomers(await searchOfflineCustomers(q))
        return
      }
      setCustomers([])
    }
  }, [])

  useEffect(() => {
    const t = setTimeout(() => void loadCustomers(customerQ), 250)
    return () => clearTimeout(t)
  }, [customerQ, loadCustomers])

  const selectCustomer = (c: ErpCustomer) => {
    setCustomerId(c.id)
    setCustomerName(c.name)
    setMobile(c.mobile || '')
    setAddress(c.address || '')
    setCustomerGst(c.gstin || '')
    setCustomerPan(c.pan || '')
    setPlaceOfSupply(
      resolveCustomerPlaceOfSupply({
        customerState: c.state,
        customerGstin: c.gstin,
        resellerDefault: defaultPlaceOfSupply,
      }),
    )
    setSelectedCustomer(c)
    setCustomerBirthdate(toIsoDateInput(c.birthdate))
    setCustomerAnniversary(toIsoDateInput(c.anniversary_date))
    setCustomerNotes(c.notes || '')
    setCustomerQ('')
    setCustomerPickIdx(-1)
    const assigned = normalizeErpCustomerSlab(c.rate_slab)
    requestSlabTransition(assigned)
    void axios
      .get<{ rows: CustomerSlabRow[] }>('/api/reseller/erp/customer-slabs', {
        params: { customer_id: c.id },
      })
      .then((res) => {
        const rows = res.data.rows || []
        setCustomerSlabs(rows)
      })
      .catch(() => setCustomerSlabs([]))
    requestAnimationFrame(() => scanRef.current?.focus())
  }

  /** Link bill to CRM: reuse when name + mobile match; create only when both are new. */
  const resolveCustomerForBill = async (): Promise<number | null> => {
    if (customerId) return customerId
    const name = (customerName || customerQ).trim()
    if (!name) return null
    const mobDigits = mobile.replace(/\D/g, '').slice(-10)
    if (mobDigits.length !== 10) return null
    try {
      const res = await axios.post<{ customer: ErpCustomer; created?: boolean; matched?: boolean }>(
        '/api/reseller/erp/customers/resolve',
        {
          name,
          mobile: mobile.trim(),
          address: address.trim() || undefined,
          pan: customerPan.trim() || undefined,
          gstin: customerGst.trim() || undefined,
          birthdate: customerBirthdate.trim() || undefined,
          anniversary_date: customerAnniversary.trim() || undefined,
          notes: customerNotes.trim() || undefined,
          rate_slab: rateSlab,
        },
      )
      selectCustomer(res.data.customer)
      return res.data.customer.id
    } catch {
      return null
    }
  }

  const saveCustomerQuick = async () => {
    const name = (customerName || customerQ).trim()
    if (!name) {
      alert('Enter a customer name to save.')
      return
    }
    setCustomerSaveBusy(true)
    const payload = {
      name,
      mobile: mobile.trim() || undefined,
      address: address.trim() || undefined,
      pan: customerPan.trim() || undefined,
      gstin: customerGst.trim() || undefined,
      birthdate: customerBirthdate.trim() || undefined,
      anniversary_date: customerAnniversary.trim() || undefined,
      notes: customerNotes.trim() || undefined,
      rate_slab: rateSlab,
    }
    try {
      const res = customerId
        ? await axios.put<{ success: boolean; customer: ErpCustomer }>(
            `/api/reseller/erp/customers/${customerId}`,
            payload,
          )
        : await axios.post<{ success: boolean; customer: ErpCustomer }>(
            '/api/reseller/erp/customers',
            payload,
          )
      selectCustomer(res.data.customer)
    } catch (e) {
      if (isOfflineOrNetworkError(e)) {
        if (!(await shouldPersistOfflineQueue())) {
          alert(erpErr(e) || 'Network error. Check connection and try again.')
          return
        }
        if (customerId && customerId > 0) {
          alert('No network. Customer details stay on this bill and will save with the bill when Wi-Fi returns.')
          return
        }
        const local = await enqueueOfflineCustomer(payload)
        selectCustomer(local)
        setOfflinePending((n) => n + 1)
        return
      }
      alert(erpErr(e))
    } finally {
      setCustomerSaveBusy(false)
    }
  }

  const onCustomerKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const list = customers.slice(0, 8)
    if (e.key === 'Enter') {
      e.preventDefault()
      if (customerQ.trim() && list.length > 0) {
        const idx = customerPickIdx >= 0 && customerPickIdx < list.length ? customerPickIdx : 0
        selectCustomer(list[idx]!)
        return
      }
      requestAnimationFrame(() => scanRef.current?.focus())
      return
    }
    if (!customerQ.trim() || !list.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCustomerPickIdx((i) => Math.min(i + 1, list.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCustomerPickIdx((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Escape') {
      setCustomerPickIdx(-1)
      setCustomerQ('')
    }
  }

  const clearDuplicateState = () => {
    setDuplicateHighlightBarcode(null)
    setDuplicateScanMsg(null)
    setScanErrorMsg(null)
  }

  const scrollToDuplicateRow = (idx: number, barcode: string) => {
    const key = barcode.trim().toLowerCase()
    if (key) setDuplicateHighlightBarcode(key)
    const row = rowRefs.current[idx]
    row?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const lineBarcodeKey = (line: ErpBillLine) => (line.barcode || line.code || '').trim().toLowerCase()

  const removeLineAt = (idx: number) => {
    setLines((p) => {
      const removedKey = lineBarcodeKey(p[idx] || {})
      const next = p.filter((_, i) => i !== idx)
      setDuplicateHighlightBarcode((prev) => {
        if (!prev || !removedKey || prev !== removedKey) return prev
        return next.some((l) => lineBarcodeKey(l) === prev) ? prev : null
      })
      return next
    })
  }

  const dismissScanBanner = () => {
    setDuplicateScanMsg(null)
    setScanErrorMsg(null)
    scanRef.current?.focus()
  }

  const openEstimateByNumber = async (rawValue?: string) => {
    const raw = (rawValue ?? estimateNoInput).trim()
    if (!raw || estimateLookupBusy) return
    setEstimateLookupBusy(true)
    setScanErrorMsg(null)
    try {
      const padded =
        /^\d+$/.test(raw) ? `ESTIMATE-${raw.padStart(3, '0')}` : raw
      const res = await axios.get<{ bills: ErpBill[] }>('/api/reseller/erp/bills', {
        params: { bill_type: 'estimate', from: '2000-01-01', q: padded },
      })
      const bills = res.data.bills || []
      const match =
        bills.find((b) => erpDocNumbersMatch(b.bill_number, raw)) ||
        bills.find((b) => erpDocNumbersMatch(b.bill_number, padded)) ||
        bills.find((b) => compactErpDocNumber(b.bill_number).endsWith(compactErpDocNumber(raw))) ||
        (bills.length === 1 ? bills[0] : null)
      if (!match) {
        setScanErrorMsg(`No estimation found for ${raw}.`)
        return
      }
      setEstimateNoInput('')
      loadedEditBillRef.current = null
      loadedCombineRef.current = null
      if (String(editIdParam || '') === String(match.id)) {
        await loadBillForEdit(match.id)
        return
      }
      router.replace(`${resellerErpModulePath('billing')}?edit=${match.id}`)
    } catch (e) {
      setScanErrorMsg(erpErr(e))
    } finally {
      setEstimateLookupBusy(false)
    }
  }

  const scanWithCode = async (rawCode: string) => {
    const code = rawCode.trim()
    if (!code || scanBusy) return
    if (/^(estimate|est)[-_\s]?\d+$/i.test(code)) {
      setScanCode('')
      await openEstimateByNumber(code)
      return
    }

      const shortcut = resolveBillingScanShortcut(code)
      if (shortcut) {
      const invoiceItem =
        shortcut === 'shipping'
          ? findShippingInvoiceItem(gstInvoiceItems) ||
            findInvoiceItemForCategory('gift', gstInvoiceItems)
          : shortcut === 'old'
            ? findInvoiceItemForCategory('jewellery', gstInvoiceItems) ||
              findInvoiceItemForCategory('articles', gstInvoiceItems)
            : findInvoiceItemForCategory(shortcut, gstInvoiceItems)
      if (!invoiceItem) {
        setScanErrorMsg(
          shortcut === 'shipping'
            ? 'Add a “Gift items” invoice item in GST settings, then try SH again.'
            : 'Configure invoice item categories in GST settings first (A / S / GJ / B / G / O shortcuts).',
        )
        setScanCode('')
        scanRef.current?.focus()
        return
      }
      setScanBusy(true)
      setScanErrorMsg(null)
      try {
        if (shortcut !== 'old' && shortcut !== 'shipping') {
          const metalHint =
            shortcut === 'gold_jewellery' || shortcut === 'gold_articles'
              ? 'gold'
              : shortcut === 'jewellery' || shortcut === 'articles' || shortcut === 'bullion'
                ? 'silver'
                : null
          const catalogKey = metalHint ? `${invoiceItem.name}::${metalHint}` : invoiceItem.name
          if (!billingCatalogs[catalogKey] && !billingCatalogs[invoiceItem.name]) {
            const catalog = await loadBillingCatalog(invoiceItem.name, metalHint)
            setBillingCatalogs((prev) => ({
              ...prev,
              [catalogKey]: catalog,
              [invoiceItem.name]: catalog,
            }))
          }
        }
        const rates =
          Array.isArray(displayRates) && displayRates.length
            ? displayRates
            : await loadDisplayRates()
        const pg = displayRatesToPerGram(rates)
        const usedCodes = lines.flatMap((l) => [l.code, l.barcode].filter(Boolean) as string[])
        const runningTagBc =
          shortcut === 'jewellery'
            ? runningTags.jewellery?.barcode
            : shortcut === 'articles'
              ? runningTags.articles?.barcode
              : shortcut === 'gold_jewellery'
                ? runningTags.gold_jewellery?.barcode
                : shortcut === 'gold_articles'
                  ? runningTags.gold_articles?.barcode
                  : undefined
        const baseLine =
          shortcut === 'shipping'
            ? createShippingBillLine(invoiceItem, usedCodes)
            : createManualBillLine(shortcut, invoiceItem, rateSlab, usedCodes, runningTagBc)
        const line = recalcLine(
          metalLedgerOn ? { ...baseLine, rateLocked: true, ratePerGram: null } : baseLine,
          {
            rates,
            goldPerG: pg.gold,
            silverPerG: pg.silver,
          },
        )
        setLines((prev) => [...prev, line])
        setScanCode('')
        const lineKey = line.code || `manual-${Date.now()}`
        focusManualCell(lineKey, firstManualEntryField(line))
      } catch (e) {
        setScanErrorMsg(erpErr(e))
        setScanCode('')
        scanRef.current?.focus()
      } finally {
        setScanBusy(false)
      }
      return
    }

    const dupIdx = isRunningTagLineBarcode(code, runningTagBarcodeKeys)
      ? -1
      : lines.findIndex((l) => (l.barcode || '').trim().toLowerCase() === code.toLowerCase())
    if (dupIdx >= 0) {
      scrollToDuplicateRow(dupIdx, code)
      setDuplicateScanMsg(`This barcode is already in the list (${code}).`)
      setScanCode('')
      scanRef.current?.focus()
      return
    }

    setScanBusy(true)
    try {
      const res = await axios.get<{ product: ErpProductHit; availability?: { label: string } }>(
        '/api/reseller/erp/products/lookup',
        { params: { code } },
      )
      let line = productToLine(res.data.product, code, rateSlab)
      if (res.data.availability?.label) line.availability = res.data.availability.label
      const mrpNames = mrpInvoiceItemNames(gstInvoiceItems)
      line = applyInvoiceItemMrpMode(line, mrpNames)
      const designKey = lineDesignLookupKey(line)
      line = mergeDesignMasterIntoBillLine(
        line,
        designKey ? designDefaultsMap[designKey] ?? null : null,
        matchCustomerSlab(line, customerSlabs),
        rateSlab,
      )
      line = applyBillingSlabToLine(line, rateSlab)
      if (metalLedgerOn) {
        line = { ...line, rateLocked: true, ratePerGram: null }
      }
      line = recalcLine(line)
      setLines((prev) => [...prev, line])
      setScanCode('')
      scanRef.current?.focus()
    } catch (e) {
      const err = e as {
        response?: {
          status?: number
          data?: { error?: string; conflicts?: SoldBillConflict[]; sold_bill?: SoldBillConflict['sold_bill'] }
        }
      }
      if (err.response?.status === 409) {
        const conflicts = err.response.data?.conflicts
        const msg = conflicts?.length
          ? formatSoldStockMessage(conflicts)
          : err.response.data?.error || 'This item is already sold.'
        setSoldStockTitle(occupancyDialogTitle(conflicts))
        setSoldStockMessage(msg)
        setSoldStockOpen(true)
        setScanErrorMsg(null)
      } else if (isOfflineOrNetworkError(e)) {
        const local = await lookupOfflineProduct(code)
        if (local && 'sold' in local) {
          setSoldStockMessage('This item is already sold.')
          setSoldStockOpen(true)
          setScanErrorMsg(null)
        } else if (local && 'product' in local) {
          let line = productToLine(local.product, code, rateSlab)
          const mrpNames = mrpInvoiceItemNames(gstInvoiceItems)
          line = applyInvoiceItemMrpMode(line, mrpNames)
          const designKey = lineDesignLookupKey(line)
          line = mergeDesignMasterIntoBillLine(
            line,
            designKey ? designDefaultsMap[designKey] ?? null : null,
            matchCustomerSlab(line, customerSlabs),
            rateSlab,
          )
          line = applyBillingSlabToLine(line, rateSlab)
          line = recalcLine(line)
          setLines((prev) => [...prev, line])
        } else {
          setScanErrorMsg('No network and this barcode is not in the device cache. Prepare this device on Wi-Fi first.')
        }
      } else {
      setScanErrorMsg(erpErr(e))
      }
      setScanCode('')
      scanRef.current?.focus()
    } finally {
      setScanBusy(false)
    }
  }

  const scan = async () => scanWithCode(scanCode)

  useBarcodeWedgeAutoSubmit(
    scanCode,
    (code) => scanWithCode(code),
    () => setScanCode(''),
    { disabled: scanBusy },
  )

  const updateLine = (idx: number, patch: Partial<ErpBillLine>) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l
        const weightPatch =
          'gross_weight' in patch || 'bag_wt' in patch || 'bags' in patch
            ? applyManualWeightPatch(l, patch)
            : patch
        return recalcLine({ ...l, ...weightPatch })
      }),
    )
  }

  const applyManualWeightPatch = (line: ErpBillLine, patch: Partial<ErpBillLine>): Partial<ErpBillLine> => {
    if (isOldExchangeManualLine(line) || isOldExchangeManualLine({ ...line, ...patch })) {
      return deriveOldExchangeGrossPatch(line, patch)
    }
    if (isManualArticlesOrJewelleryLine(line) || isManualArticlesOrJewelleryLine({ ...line, ...patch })) {
      const derived = deriveManualNetWeightPatch(line, patch)
      return derived ?? patch
    }
    const merged = { ...line, ...patch }
    const gross = merged.gross_weight
    if (gross != null && Number.isFinite(Number(gross))) {
      const stone =
        merged.stone_wt != null && Number.isFinite(Number(merged.stone_wt)) ? Number(merged.stone_wt) : 0
      const bagCount =
        merged.bags != null && String(merged.bags).trim() !== '' && Number.isFinite(Number(merged.bags))
          ? Math.max(0, Number(merged.bags))
          : 0
      const bagUnitWt =
        merged.bag_wt != null && Number.isFinite(Number(merged.bag_wt)) ? Number(merged.bag_wt) : 0
      let bagDeduction = 0
      if (bagCount > 0 && bagUnitWt > 0) {
        bagDeduction = bagCount * bagUnitWt
      } else if (bagUnitWt > 0) {
        bagDeduction = bagUnitWt
      }
      const net = Number(gross) - bagDeduction - stone
      if (Number.isFinite(net) && net >= 0) {
        const weightGm = Math.round(net * 1000) / 1000
        return { ...patch, weightGm, originalWeightGm: weightGm }
      }
    }
    return patch
  }

  const updateManualLine = (idx: number, patch: Partial<ErpBillLine>) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l
        const weightPatch =
          l.manualEntry &&
          ('gross_weight' in patch ||
            'bag_wt' in patch ||
            'bags' in patch ||
            'weightGm' in patch ||
            'oldDustStoneGm' in patch)
            ? applyManualWeightPatch(l, patch)
            : patch
        return recalcLine({ ...l, ...weightPatch })
      }),
    )
  }

  const applyCatalogProductSelection = useCallback(
    (lineIdx: number, productName: string, after?: () => void) => {
      setLines((prev) => {
        const line = prev[lineIdx]
        if (!line) return prev
        const product = findCatalogProduct(line.designProductCatalog, productName)
        if (!product) {
          return prev.map((l, i) =>
            i === lineIdx ? recalcLine({ ...l, name: productName.trim() }) : l,
          )
        }
        let patch = patchLineFromCatalogProduct(line, product) as Partial<ErpBillLine>
        const needsFinishPick = catalogProductNeedsFinishPick(product)
        if (
          patch.mrpMode &&
          product.fixed_price &&
          !needsFinishPick &&
          !shouldUseWeightSilverNotMrp({ ...line, ...patch })
        ) {
          const list = product.fixed_price
          const slabPrice = giftMrpSlabPrice(list, rateSlab, slabSettings)
          patch = {
            ...patch,
            mrpListPrice: list,
            fixed_price: slabPrice,
            unitInr: slabPrice,
            qty: Math.max(1, Number(line.qty) || 1),
          }
        }
        if (shouldUseWeightSilverNotMrp({ ...line, ...patch })) {
          patch = {
            ...patch,
            mrpMode: false,
            mrpListPrice: null,
            unitInr: null,
          }
        }
        return prev.map((l, i) => (i === lineIdx ? recalcLine({ ...l, ...patch }) : l))
      })
      after?.()
    },
    [recalcLine, rateSlab, slabSettings],
  )

  const applyDesignDefaults = useCallback(
    async (lineIdx: number, styleCode: string, sku: string, afterApply?: () => void) => {
      try {
        const current = lines[lineIdx]
        const metalHint =
          (current && isManualMetalLockedLine(current)
            ? lockedManualMetalType(current)
            : String(current?.metal_type || '').toLowerCase().includes('gold')
              ? 'gold'
              : String(current?.metal_type || '').toLowerCase().includes('silver')
                ? 'silver'
                : null) || null
        const linePurity =
          current?.purity != null && Number.isFinite(Number(current.purity)) && Number(current.purity) > 0
            ? Number(current.purity)
            : null
        const res = await axios.get<{ defaults: Record<string, unknown> | null }>(
          '/api/reseller/erp/design-master/lookup',
          {
            params: {
              style_code: styleCode,
              sku,
              ...(metalHint ? { jewellery_metal: metalHint } : {}),
              ...(metalHint === 'gold' && linePurity != null ? { purity: linePurity } : {}),
            },
          },
        )
        const d = res.data.defaults
        let catalogProducts: DesignCatalogProduct[] = []
        try {
          const cat = await axios.get<{ products: DesignCatalogProduct[] }>(
            '/api/reseller/erp/design-master/catalog-products',
            { params: { style_code: styleCode, sku, detailed: '1' } },
          )
          catalogProducts = cat.data.products || []
        } catch {
          catalogProducts = []
        }
        if (!d) {
          setLines((prev) =>
            prev.map((l, i) => {
              if (i !== lineIdx) return l
              let next: ErpBillLine = {
                ...l,
                style_code: styleCode,
                sku,
                name: '',
                mrpMode: undefined,
                fixed_price: null,
                unitInr: null,
                weightGm: null,
                originalWeightGm: null,
                designSizeOptions: undefined,
                designBoxOptions: undefined,
                designFinishOptions: undefined,
                designProductOptions: catalogProducts.map((p) => ({
                  name: p.name,
                  image_url: p.image_url ?? null,
                })),
                designProductCatalog: catalogProducts,
              }
              next = mergeDesignMasterIntoBillLine(
                { ...next, mcUserLocked: false },
                null,
                matchCustomerSlab(next, customerSlabs),
                rateSlab,
              )
              next = applyBillingSlabToLine(next, rateSlab)
              return recalcLine(next)
            }),
          )
          afterApply?.()
          return
        }
        const storedNames = Array.isArray((d as { product_names?: unknown }).product_names)
          ? ((d as { product_names: DesignCatalogProduct[] }).product_names)
          : []
        const skuSizeVariants = Array.isArray(
          (d as { size_variants?: { size_label: string; fixed_price_mrp?: number | null }[] })
            .size_variants,
        )
          ? (d as { size_variants: { size_label: string; fixed_price_mrp?: number | null }[] })
              .size_variants
          : []
        let mergedCatalog = mergeCatalogProductsForStyleSku(storedNames, catalogProducts)
        mergedCatalog = enrichCatalogWithSkuSizeVariants(mergedCatalog, skuSizeVariants)
        const mergedProducts = mergedCatalog.map((p) => ({
          name: p.name,
          image_url: p.image_url ?? null,
        }))
        setLines((prev) =>
          prev.map((l, i) => {
            if (i !== lineIdx) return l
            const giftManual = l.manualCategory === 'gift'
            const locked = isManualMetalLockedLine(l)
            const lockedMetal = locked ? lockedManualMetalType(l) : null
            let next: ErpBillLine = {
              ...l,
              style_code: styleCode,
              sku,
              name: '',
              designSizeOptions: undefined,
              designProductOptions: mergedProducts,
              designProductCatalog: mergedCatalog,
              designBoxOptions: undefined,
              designFinishOptions: undefined,
              mrpMode: undefined,
              mrpListPrice: null,
              fixed_price: null,
              unitInr: null,
              weightGm: null,
              originalWeightGm: null,
              size: null,
              box_charges: 0,
              stone_charges: 0,
            }
            if (giftManual) {
              next = {
                ...next,
                purity: null,
                metal_type: null,
                wastage_pct: null,
                mc_rate: null,
                mc_rate_catalog: null,
                mc_type: null,
              }
            } else {
              next = mergeDesignMasterIntoBillLine(
                { ...next, mcUserLocked: false },
                d as DesignMasterDefaults,
                matchCustomerSlab(
                  {
                    ...next,
                    metal_type: lockedMetal || next.metal_type,
                  },
                  customerSlabs,
                ),
                rateSlab,
              )
              if (locked) {
                next = {
                  ...next,
                  metal_type: lockedMetal || next.metal_type,
                  invoice_item_name: l.invoice_item_name,
                  hsn_code: l.hsn_code,
                  manualCategory: l.manualCategory,
                }
              }
              next = applyBillingSlabToLine(next, rateSlab)
            }
            return recalcLine(next)
          }),
        )
        afterApply?.()
      } catch {
        setLines((prev) =>
          prev.map((l, i) => {
            if (i !== lineIdx) return l
            return recalcLine({
              ...l,
              style_code: styleCode,
              sku,
              name: '',
            })
          }),
        )
        afterApply?.()
      }
    },
    [recalcLine, rateSlab, lines, customerSlabs],
  )

  const unlockLineRates = (list: ErpBillLine[]) =>
    list.map((l) => ({ ...l, rateLocked: false }))

  const applyMetalLedgerRateHold = (line: ErpBillLine): ErpBillLine =>
    metalLedgerOn ? { ...line, rateLocked: true, ratePerGram: null } : line

  const requestSlabTransition = useCallback(
    (next: ErpRateSlab) => {
      if (metalLedgerOn) {
        if (next === rateSlab) {
          setLines((prev) => (prev.length ? transitionLinesForSlab(prev, next) : prev))
          return
        }
        void loadDisplayRates().then((rates) => {
          const pg = displayRatesToPerGram(rates)
          setRateSlab(next)
          setLines((prev) => {
            if (!prev.length) return prev
            const held = prev.map((line) =>
              isLineRateUnfixed(line) ? applyMetalLedgerRateHold(line) : line,
            )
            return transitionLinesForSlab(held, next, rates, pg.gold, pg.silver)
          })
        })
        return
      }

      if (next === rateSlab && (next === 'R' || next === 'Q')) {
        setLines((prev) => (prev.length ? transitionLinesForSlab(prev, next) : prev))
        return
      }

      const fromWholesale = erpSlabUsesWholesaleMetal(rateSlab)
      const toWholesale = erpSlabUsesWholesaleMetal(next)

      if (toWholesale) {
        setPendingSlab(next)
        setModalWhGold('')
        setModalWhSilver('')
        setShowWholesaleModal(true)
        return
      }

      if (fromWholesale) {
        setPendingSlab(next)
        void loadDisplayRates().then((rates) => {
          const pg = displayRatesToPerGram(rates)
          setEditGold(String(pg.gold || ''))
          setEditSilver(String(pg.silver || ''))
          setShowRateEdit(true)
        })
        return
      }

      void loadDisplayRates().then((rates) => {
        const pg = displayRatesToPerGram(rates)
        setRateSlab(next)
        setLines((prev) =>
          prev.length ? transitionLinesForSlab(prev, next, rates, pg.gold, pg.silver) : prev,
        )
      })
    },
    [rateSlab, transitionLinesForSlab, loadDisplayRates, metalLedgerOn],
  )

  const onSlabChange = (next: ErpRateSlab) => {
    requestSlabTransition(next)
  }

  const slabSelectValue =
    (showWholesaleModal || showRateEdit) && pendingSlab ? pendingSlab : rateSlab

  const openEditWholesale = () => {
    setPendingSlab(null)
    setModalWhGold(wholesaleGold != null ? String(wholesaleGold) : '')
    setModalWhSilver(wholesaleSilver != null ? String(wholesaleSilver) : '')
    setShowWholesaleModal(true)
  }

  useEffect(() => {
    if (!showWholesaleModal) return
    const t = window.setTimeout(() => modalWhSilverRef.current?.focus(), 0)
    return () => window.clearTimeout(t)
  }, [showWholesaleModal])

  useEffect(() => {
    if (!showRateEdit) return
    const t = window.setTimeout(() => rateEditSilverRef.current?.focus(), 0)
    return () => window.clearTimeout(t)
  }, [showRateEdit])

  const applyWholesaleSlab = () => {
    const gRaw = modalWhGold.trim()
    const sRaw = modalWhSilver.trim()
    const g = gRaw ? Number(gRaw) : null
    const s = sRaw ? Number(sRaw) : null
    const hasGold = g != null && Number.isFinite(g) && g > 0
    const hasSilver = s != null && Number.isFinite(s) && s > 0
    if (!hasGold && !hasSilver) {
      alert('Enter wholesale gold or silver ₹/g')
      return
    }
    if (gRaw && !hasGold) {
      alert('Enter a valid gold ₹/g')
      return
    }
    if (sRaw && !hasSilver) {
      alert('Enter a valid silver ₹/g')
      return
    }
    const silverStored =
      hasSilver && s != null && minusThreePctSilver ? applyMinusThreePctSilverRateInput(s) : s
    const gVal = hasGold ? g : wholesaleGold
    const sVal = hasSilver ? silverStored : wholesaleSilver
    if (hasGold) setWholesaleGold(g)
    if (hasSilver && silverStored != null) setWholesaleSilver(silverStored)
    const nextSlab = pendingSlab ?? rateSlab
    if (pendingSlab) setRateSlab(pendingSlab)
    const whGold = gVal
    const whSilver = sVal
    setLines((prev) =>
      prev.map((line) => {
        const withGift = applyGiftMrpForSlabChange(line, nextSlab, slabSettings)
        const slabAligned = applyBillingSlabToLine(withGift, nextSlab)
        const keepLockedMetal =
          line.rateLocked && Number(line.ratePerGram) > 0
        const base: ErpBillLine = keepLockedMetal
          ? slabAligned
          : {
              ...slabAligned,
              rateLocked: false,
              ratePerGram: null,
              displayMcInr: null,
              displayWastagePct: null,
              displayMcBeforeDiscount: null,
              displayMcDiscountPct: null,
            }
        return recalcLine({ ...base, rateLocked: false }, {
          slab: nextSlab,
          wholesaleGold: whGold,
          wholesaleSilver: whSilver,
        })
      }),
    )
    setShowWholesaleModal(false)
    setPendingSlab(null)
  }

  const applyRateEdit = () => {
    const g = Number(editGold)
    const s = Number(editSilver)
    if (!Number.isFinite(g) || g <= 0 || !Number.isFinite(s) || s <= 0) {
      alert('Enter valid gold and silver rates')
      return
    }
    const silverStored = minusThreePctSilver ? applyMinusThreePctSilverRateInput(s) : s
    const rates = perGramToDisplayRates(g, silverStored)
    const nextSlab = pendingSlab ?? rateSlab
    if (pendingSlab) {
      setRateSlab(pendingSlab)
      setWholesaleGold(null)
      setWholesaleSilver(null)
    }
    setGoldPerG(g)
    setSilverPerG(silverStored)
    setDisplayRates(rates)
    setLines((prev) => {
      const unlocked = unlockLineRates(prev)
      if (!prev.length) return unlocked
      return transitionLinesForSlab(unlocked, nextSlab, rates, g, silverStored)
    })
    setShowRateEdit(false)
    setPendingSlab(null)
  }

  const rateUnfix = () => {
    setLines((prev) =>
      prev.map((l) => recalcLine({ ...l, ratePerGram: null, rateLocked: true })),
    )
  }

  const rateFix = () => {
    if (erpSlabUsesWholesaleMetal(rateSlab)) {
      setPendingSlab(null)
      setModalWhGold(wholesaleGold != null ? String(wholesaleGold) : '')
      setModalWhSilver(wholesaleSilver != null ? String(wholesaleSilver) : '')
      setShowWholesaleModal(true)
      return
    }
    void loadDisplayRates().then((rates) => {
      const pg = displayRatesToPerGram(rates)
      setEditGold(String(pg.gold || ''))
      setEditSilver(String(pg.silver || ''))
      setShowRateEdit(true)
    })
  }

  const ratesUnfixed = useMemo(() => billLinesRatesUnfixed(lines), [lines])
  const metalLedgerLiteFooter = metalLedgerOn && ratesUnfixed

  const designLookupKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const l of lines) {
      const k = lineDesignLookupKey(l)
      if (k) keys.add(k)
    }
    return [...keys].sort().join('\n')
  }, [lines])

  useEffect(() => {
    if (!designLookupKeys) {
      setDesignDefaultsMap({})
      return
    }
    const pairs = designLookupKeys.split('\n').map((row) => {
      const parts = row.split('|')
      const style_code = parts[0]
      const sku = parts[1]
      const metal = parts[2]
      const purityRaw = parts[3]
      const purityNum = purityRaw != null && purityRaw !== '' ? Number(purityRaw) : null
      return {
        style_code,
        sku,
        metal_type: metal === 'GOLD' ? 'gold' : metal === 'SILVER' ? 'silver' : undefined,
        ...(purityNum != null && Number.isFinite(purityNum) ? { purity: purityNum } : {}),
      }
    })
    void axios
      .post<{ defaults: Record<string, DesignMasterDefaults> }>(
        '/api/reseller/erp/design-master/bulk-lookup',
        { pairs },
      )
      .then((res) => setDesignDefaultsMap(res.data.defaults || {}))
      .catch(() => setDesignDefaultsMap({}))
  }, [designLookupKeys])

  useEffect(() => {
    if (!lines.length) return
    const refreshSlabPricing =
      slabPricingRefreshRef.current.customerId !== customerId ||
      slabPricingRefreshRef.current.rateSlab !== rateSlab ||
      slabPricingRefreshRef.current.customerSlabsRef !== customerSlabs
    slabPricingRefreshRef.current = { customerId, rateSlab, customerSlabsRef: customerSlabs }
    setLines((prev) =>
      prev.map((l) => {
        const base = refreshSlabPricing ? { ...l, mcUserLocked: false } : l
        const key = lineDesignLookupKey(base)
        let next = mergeDesignMasterIntoBillLine(
          base,
          key ? designDefaultsMap[key] ?? null : null,
          matchCustomerSlab(base, customerSlabs),
          rateSlab,
        )
        next = applyBillingSlabToLine(next, rateSlab)
        if (metalLedgerOn && isLineRateUnfixed(next)) {
          next = { ...next, rateLocked: true, ratePerGram: null }
        }
        return recalcLine(next)
      }),
    )
  }, [customerSlabs, customerId, rateSlab, metalLedgerOn, designDefaultsMap, recalcLine, designLookupKeys])

  const remergeLinePricing = useCallback(
    (line: ErpBillLine): ErpBillLine => {
      const base = { ...line, mcUserLocked: false }
      const key = lineDesignLookupKey(base)
      let next = mergeDesignMasterIntoBillLine(
        base,
        key ? designDefaultsMap[key] ?? null : null,
        matchCustomerSlab(base, customerSlabs),
        rateSlab,
      )
      next = applyBillingSlabToLine(next, rateSlab)
      if (metalLedgerOn && isLineRateUnfixed(next)) {
        next = { ...next, rateLocked: true, ratePerGram: null }
      }
      return recalcLine(next)
    },
    [designDefaultsMap, customerSlabs, rateSlab, metalLedgerOn, recalcLine],
  )

  const totals = useMemo(() => {
    let taxable = 0
    let gst = 0
    let net = 0
    let count = 0
    let mcSum = 0
    for (const l of lines) {
      count += erpLineBillPieceCount(l)
      const bd = computeLineBreakdown(
        l,
        displayRates,
        rateSlab,
        slabSettings,
        wholesaleGold,
        wholesaleSilver,
        goldPerG,
        silverPerG,
        goldSlabRShowMc,
        { gstEnabled },
      )
      taxable += bd.taxable
      gst += (bd.cgst || 0) + (bd.sgst || 0)
      net += bd.total
      mcSum += Math.round(bd.mc || 0)
    }
    const weight = pdfFooterTotalWeightGm(lines, ratesUnfixed, rateSlab)
    const metalWt = pdfFooterWeightByMetal(lines, ratesUnfixed, rateSlab)
    return {
      subtotal: taxable,
      gst,
      net,
      weight,
      goldWeightGm: metalWt.goldGm,
      silverWeightGm: metalWt.silverGm,
      count,
      mcSum,
    }
  }, [
    lines,
    displayRates,
    rateSlab,
    slabSettings,
    wholesaleGold,
    wholesaleSilver,
    goldPerG,
    silverPerG,
    goldSlabRShowMc,
    gstEnabled,
    ratesUnfixed,
  ])

  const resetBill = () => {
    billLoadGen.current += 1
    suppressEditLoadRef.current = true
    loadedEditBillRef.current = null
    clearDuplicateState()
    setLines([])
    setScanCode('')
    setCustomerQ('')
    setCustomerId(null)
    setCustomerSlabs([])
    setCustomerName('')
    setMobile('')
    setAddress('')
    setCustomerPan('')
    setCustomerGst('')
    setPlaceOfSupply(defaultPlaceOfSupply)
    setSelectedCustomer(null)
    setRateSlab(defaultBillingSlab)
    setWholesaleGold(null)
    setWholesaleSilver(null)
    setEditingBillId(null)
    setEditingBillNumber(null)
    setEditingBillType(null)
    setEditingBillStatus(null)
    setCombinedSourceEstimateIds([])
    setCombinedEstimateNumbers('')
    setGstEnabled(true)
    setAdvancePaidInr('')
    setCollectedAmountInr('')
    setCashDiscountInr('')
    setPaymentMethod('bank')
    setCashAmountInr('')
    setOnlineAmountInr('')
    setCardAmountInr('')
    setEstimateNarration('')
    clearDraftStorage()
    void loadDisplayRates()
    router.replace(resellerErpModulePath('billing'))
  }

  const parsedAdvance = Math.max(0, parseFloat(advancePaidInr) || 0)
  const parsedCollected =
    collectedAmountInr.trim() !== '' && Number.isFinite(parseFloat(collectedAmountInr))
      ? parseFloat(collectedAmountInr)
      : null
  const parsedExplicitCashDiscount =
    cashDiscountInr.trim() !== '' && Number.isFinite(parseFloat(cashDiscountInr))
      ? parseFloat(cashDiscountInr)
      : null
  const discountSummary = useMemo(
    () =>
      computeBillingDiscountSummary({
        netTotal: totals.net,
        collectedAmount: parsedCollected,
        explicitCashDiscountInr: parsedExplicitCashDiscount,
        lines,
        rateSlab,
        silverPerG,
        displayRates,
      }),
    [totals.net, parsedCollected, parsedExplicitCashDiscount, lines, rateSlab, silverPerG, displayRates],
  )
  const balanceDue = Math.max(0, totals.net - parsedAdvance)
  const isOfficialGstBill = !shouldRouteSaleToShadow({
    customerGst,
    paymentMethod,
    collectedAmountInr: parsedCollected,
    jainavModeUnlocked: shadowUnlocked,
  })
  const previewLane = previewLedgerLane(paymentMethod, collectedAmountInr, shadowUnlocked)
  const effectiveGstEnabled = gstEnabled

  const metalLedgerLiteTotals = useMemo(() => {
    if (!metalLedgerOn || !ratesUnfixed) return null
    return computeMetalBillSummary({
      lines,
      slab: rateSlab,
      gstOn: effectiveGstEnabled,
    })
  }, [metalLedgerOn, ratesUnfixed, lines, rateSlab, effectiveGstEnabled])

  const jainavMetalOwedGm = useMemo(
    () => (isOfficialGstBill ? 0 : sumJainavMetalOwedGm(lines, rateSlab)),
    [isOfficialGstBill, lines, rateSlab],
  )
  const jainavMcOwedInr = useMemo(
    () =>
      isOfficialGstBill
        ? 0
        : sumJainavMcOwedInr(
            lines,
            displayRates,
            rateSlab,
            slabSettings,
            wholesaleGold,
            wholesaleSilver,
            goldPerG,
            silverPerG,
            goldSlabRShowMc,
            false,
          ),
    [
      isOfficialGstBill,
      lines,
      displayRates,
      rateSlab,
      slabSettings,
      wholesaleGold,
      wholesaleSilver,
      goldPerG,
      silverPerG,
      goldSlabRShowMc,
    ],
  )

  const resolveBillTotal = (billType: 'sale' | 'estimate') =>
    resolveErpBillTotalInr({
      linesNetTotal: totals.net,
      billType,
      explicitCashDiscountInr: parsedExplicitCashDiscount,
      collectedAmountInr: parsedCollected,
      shadowSaleUsesCollected: false,
    })
  const displayNetTotalInr =
    parsedExplicitCashDiscount != null
      ? resolveBillTotal('estimate')
      : totals.net

  const buildPayload = (
    billType: 'sale' | 'estimate',
    status: string,
    extra?: {
      bill_number?: string
      placeOfSupply?: string
      customerId?: number | null
      billKind?: ErpBillKind
    },
  ) => {
    const metalBill = billType === 'sale' && extra?.billKind === 'metal' && metalLedgerOn
    const jobWork = findJobWorkInvoiceItem(gstInvoiceItems)
    const metalSummary = metalBill
      ? computeMetalBillSummary({
          lines,
          slab: rateSlab,
          gstOn: effectiveGstEnabled,
        })
      : null
    const unfixedMetalEstimate =
      metalLedgerOn &&
      ratesUnfixed &&
      billType === 'estimate' &&
      !metalBill
    const unfixedMetalSummary = unfixedMetalEstimate
      ? computeMetalBillSummary({
          lines,
          slab: rateSlab,
          gstOn: effectiveGstEnabled,
        })
      : null
    const billTotalInr = metalSummary
      ? metalSummary.roundedTotal
      : unfixedMetalSummary
        ? unfixedMetalSummary.roundedTotal
        : resolveBillTotal(billType)
    const linkedCustomerId = extra?.customerId !== undefined ? extra.customerId : customerId
    return {
    bill_type: billType,
    customer_id: linkedCustomerId,
    customer_name: customerName,
    total_inr: billTotalInr,
    gst_enabled: effectiveGstEnabled,
    status,
    ...(extra?.bill_number ? { bill_number: extra.bill_number } : {}),
    notes: address ? `Rate slab ${rateSlab} · ${address}` : `Rate slab ${rateSlab}`,
    lines: lines.map((l) => ({ ...l, lineTotalInr: l.lineTotalInr ?? 0 })),
    session: {
      ...buildErpBillSession({
        rateSlab,
        wholesaleGold,
        wholesaleSilver,
        goldPerG,
        silverPerG,
        displayRates,
        mobile,
        address,
        lines,
        advancePaidInr: parsedAdvance,
        pan: customerPan,
        customerGst,
        placeOfSupply: extra?.placeOfSupply ?? placeOfSupply,
        collectedAmountInr: parsedCollected,
        paymentMethod,
        cashAmountInr:
          paymentMethod === 'mixed' && cashAmountInr.trim() !== '' ? Number(cashAmountInr) : null,
        onlineAmountInr:
          paymentMethod === 'mixed' && onlineAmountInr.trim() !== '' ? Number(onlineAmountInr) : null,
        cardAmountInr:
          paymentMethod === 'mixed' && cardAmountInr.trim() !== '' ? Number(cardAmountInr) : null,
        mcDiscountInr: discountSummary.mcDiscountInr,
        cashDiscountInr: parsedExplicitCashDiscount,
        totalDiscountInr: discountSummary.totalDiscountInr,
        netTotalInr: metalSummary
          ? metalSummary.roundedTotal
          : unfixedMetalSummary
            ? unfixedMetalSummary.roundedTotal
            : totals.net,
        goldSlabRShowMc,
        gstEnabled: effectiveGstEnabled,
        metalLedgerShop: metalLedgerOn,
        operatorDisplayName: operator?.displayName || operator?.username || '',
        estimateNarration: estimateNarration.trim() || null,
        ...(billType === 'sale' && !isOfficialGstBill
          ? {
              jainavMetalOwedGm: metalSummary
                ? metalSummary.weightGm
                : jainavMetalOwedGm > 0
                  ? jainavMetalOwedGm
                  : undefined,
              jainavMcOwedInr: metalSummary
                ? metalSummary.roundedTotal
                : jainavMcOwedInr > 0
                  ? jainavMcOwedInr
                  : undefined,
            }
          : {}),
      }),
      ...((metalBill && metalSummary) || unfixedMetalSummary
        ? {
            metalLedgerWeightGm: (metalSummary || unfixedMetalSummary)!.weightGm,
            ...(() => {
              const split = pdfFooterWeightByMetal(lines, ratesUnfixed, rateSlab)
              return {
                metalLedgerGoldWeightGm: split.goldGm > 0 ? split.goldGm : undefined,
                metalLedgerSilverWeightGm: split.silverGm > 0 ? split.silverGm : undefined,
              }
            })(),
            ...(unfixedMetalSummary && !metalBill
              ? {
                  metalLedgerMcInr: unfixedMetalSummary.mcInr,
                  metalLedgerGstInr: unfixedMetalSummary.gstInr,
                }
              : {}),
            ...(metalBill && metalSummary
              ? {
                  metal_bill: true,
                  metal_ledger_mode: 'metal' as const,
                  metalBillMcInr: metalSummary.mcInr,
                  metalBillGstInr: metalSummary.gstInr,
                  metalBillNetInr: metalSummary.roundedTotal,
                  metalBillItemName: jobWork.name,
                  metalBillHsn: jobWork.hsn,
                  jainavMetalOwedGm: metalSummary.weightGm,
                  jainavMcOwedInr: metalSummary.roundedTotal,
                }
              : {}),
          }
        : {}),
      ...(combinedSourceEstimateIds.length > 0
        ? {
            combinedFromEstimates: combinedEstimateNumbers,
            sourceEstimateIds: combinedSourceEstimateIds,
          }
        : {}),
    },
    ...(combinedSourceEstimateIds.length > 0 && billType === 'sale'
      ? { source_estimate_ids: combinedSourceEstimateIds }
      : editingBillId &&
          isOpenEstimateBillType(editingBillType) &&
          billType === 'sale' && { source_estimate_id: editingBillId }),
    }
  }

  const persistBill = async (
    billType: 'sale' | 'estimate',
    status: string,
    opts?: { skipReset?: boolean; bill_number?: string; placeOfSupply?: string; billKind?: ErpBillKind },
  ): Promise<ErpBill | null> => {
    if (saveBusy || lines.length === 0) return null
    setSaveBusy(true)
    const linkedCustomerId = await resolveCustomerForBill()
    const payload = buildPayload(billType, status, {
      bill_number: opts?.bill_number,
      placeOfSupply: opts?.placeOfSupply,
      customerId: linkedCustomerId ?? customerId,
      billKind: opts?.billKind,
    })
    try {
      let bill: ErpBill
      if (editingBillId && billType === 'estimate') {
        const res = await axios.put<{ bill: ErpBill }>(`/api/reseller/erp/bills/${editingBillId}`, payload)
        bill = res.data.bill
        setEditingBillType('estimate')
        setEditingBillStatus(bill.status || status)
      } else {
        const res = await axios.post<{ bill: ErpBill; shadow?: boolean; lane?: 'hitesh' | 'jainav' }>(
          '/api/reseller/erp/bills',
          payload,
        )
        bill = res.data.bill
        if (billType === 'sale' && res.data.shadow) {
          ;(bill as ErpBill & { shadow?: boolean; lane?: string }).shadow = true
          ;(bill as ErpBill & { lane?: string }).lane = res.data.lane
        }
        if (billType === 'estimate') {
          setEditingBillId(bill.id)
          setEditingBillNumber(bill.bill_number)
          setEditingBillType('estimate')
          setEditingBillStatus(bill.status || status)
          router.replace(`${resellerErpModulePath('billing')}?edit=${bill.id}`)
        }
      }
      if (billType === 'sale' && !opts?.skipReset) {
        resetBill()
      }
      return bill
    } catch (e) {
      const err = e as {
        response?: { status?: number; data?: { error?: string; conflicts?: SoldBillConflict[] } }
      }
      if (err.response?.status === 409 && err.response.data?.conflicts?.length) {
        setSoldStockTitle(occupancyDialogTitle(err.response.data.conflicts))
        setSoldStockMessage(formatSoldStockMessage(err.response.data.conflicts))
        setSoldStockOpen(true)
      } else if (isOfflineOrNetworkError(e)) {
        if (!(await shouldPersistOfflineQueue())) {
          alert(erpErr(e) || 'Network error. Check connection and try again.')
          return null
        }
        try {
          const queued = await enqueueOfflineDocument({
            type: billType,
            payload: payload as Record<string, unknown>,
          })
          setOfflinePending((n) => n + 1)
          if (billType === 'estimate') {
            setEditingBillId(queued.id)
            setEditingBillNumber(queued.bill_number)
            setEditingBillStatus(queued.status)
          }
          if (billType === 'sale' && !opts?.skipReset) resetBill()
          return queued
        } catch (qe) {
          alert(erpErr(qe))
          return null
        }
      } else {
      alert(erpErr(e))
      }
      return null
    } finally {
      setSaveBusy(false)
    }
  }

  const confirmSaveBill = async (opts: {
    billNumber: string
    placeOfSupply: string
    billKind?: ErpBillKind
  }) => {
    if (ratesUnfixed && !(metalLedgerOn && opts.billKind === 'metal')) {
      setSaveConfirmOpen(false)
      alert(
        metalLedgerOn
          ? 'Rates are not fixed yet. Use Metal bill, or tap Rate fix before an Amount bill.'
          : 'Rates are unfixed. Fix rates before saving a completed sales bill — use Generate quote for rate-unfix estimates.',
      )
      return
    }
    setSaveConfirmOpen(false)
    clearDuplicateState()
    const bill = await persistBill('sale', 'completed', {
      skipReset: true,
      bill_number: opts.billNumber || undefined,
      placeOfSupply: opts.placeOfSupply || placeOfSupply,
      billKind: metalLedgerOn && opts.billKind === 'metal' ? 'metal' : 'amount',
    })
    if (!bill) return
    const shadowBill = bill as ErpBill & { shadow?: boolean; lane?: 'hitesh' | 'jainav' }
    const billNo = String(bill.bill_number || '')
    const skipGstInvoice =
      Boolean(shadowBill.shadow) ||
      !isOfficialGstBill ||
      shadowUnlocked ||
      previewLane === 'jainav' ||
      effectiveGstEnabled === false ||
      bill.gst_enabled === false ||
      billNo.startsWith('OFF-') ||
      shadowBill.lane === 'jainav' ||
      shadowBill.lane === 'hitesh'
    if (skipGstInvoice) {
      setLedgerSavedMeta({
        billNumber: bill.bill_number || '',
        lane: shadowBill.lane === 'hitesh' ? 'hitesh' : 'jainav',
      })
      setLedgerSavedOpen(true)
      return
    }
    try {
      const payload = await buildErpSalesPdfPayload({
        bill,
        brandLabel,
        customerName,
        mobile,
        customerAddress: address,
        customerPan,
        customerGst,
        slabSettingsRaw: auth.user,
      })
      setSavedBill(bill)
      setSavedPdfPayload(payload)
      setSavedBillOpen(true)
    } catch (e) {
      console.error(e)
      alert('Bill saved but invoice PDF could not be created.')
      resetBill()
    }
  }

  const onLedgerSavedDone = () => {
    setLedgerSavedMeta(null)
    resetBill()
  }

  const onSavedBillDone = () => {
    setSavedBill(null)
    setSavedPdfPayload(null)
    resetBill()
  }

  const generateQuote = async (modeOverride?: ErpQuoteOutputMode) => {
    if (String(editingBillStatus || '').toLowerCase() === 'billed') {
      alert('This estimation is already billed. Products are shown for reference.')
      return
    }
    if (narrationRequired && !estimateNarration.trim()) {
      alert('Select a narration before generating an estimate.')
      return
    }
    if (modeOverride) setQuoteOutputOverride(modeOverride)
    const mode = modeOverride ?? quoteOutputMode
    clearDuplicateState()
    const status = deriveEstimateStatus({
      lines,
      advancePaidInr: parsedAdvance,
      keepCancelled: true,
      currentStatus: editingBillStatus,
    })
    const bill = await persistBill('estimate', status, { skipReset: true })
    if (!bill) return

    const wantsPdf = mode === 'pdf' || mode === 'both'
    const wantsEpson = mode === 'epson' || mode === 'both'
    const wantsBillsBanao = mode === 'bills_banao'

    try {
      if (wantsEpson) {
        const usesSheet = workstation.estimatePrinterKind === 'sheet'
        try {
          const msg = usesSheet
            ? await printErpEstimateSheet(bill.id)
            : await printErpEstimateThermal(bill.id)
          alert(msg)
        } catch (e) {
          const errMsg =
            (e as Error)?.message ||
            (e as { response?: { data?: { error?: string } } })?.response?.data?.error ||
            (usesSheet
              ? 'Could not print on Epson L3310 — recopy erp-print-service (include windows-gdi-print.ps1), restart START-KC-Label-Print.bat, and check Hardware → Epson sheet estimate printer.'
              : 'Could not print estimate on Epson — start the local print agent on this PC and check Hardware → Epson billing printer.')
          if (!wantsPdf) {
            alert(errMsg)
            return
          }
          alert(`${errMsg}\n\nPDF quote will still open.`)
        }
      }

      if (wantsBillsBanao) {
        try {
          const msg = await printErpEstimateThermalBillsBanao(bill.id)
          alert(msg)
        } catch (e) {
          const errMsg =
            (e as Error)?.message ||
            (e as { response?: { data?: { error?: string } } })?.response?.data?.error ||
            'Could not print on Bills Banao — pair the printer, start START-KC-Label-Print.bat, and check Hardware → Bills Banao printer name.'
          alert(errMsg)
          return
        }
      }

      if (wantsPdf) {
      await shareErpQuotePdf({
        bill,
        brandLabel,
        customerName,
        mobile,
        slabSettingsRaw: auth.user,
          layoutMode: pdfLayoutMode,
        onSheet: (payload) => {
          setPdfSharePayload(payload)
          setPdfShareOpen(true)
        },
      })
      }
    } catch (e) {
      console.error(e)
      alert('Estimate saved but output could not be completed.')
    }
  }

  const cellVal = (line: ErpBillLine, key: string): string | number => {
    switch (key) {
      case 'barcode':
        return line.barcode || ''
      case 'sku':
        return erpBillLineSkuDisplay(line)
      case 'style_code':
        return line.style_code || '—'
      case 'name':
        return erpBillLineNameDisplay(line)
      case 'invoice_item_name':
        return line.invoice_item_name || erpBillLineNameDisplay(line)
      case 'hsn_code':
        return line.hsn_code || ''
      case 'size':
        return line.size || '—'
      case 'weightGm': {
        const net = line.originalWeightGm ?? line.weightGm
        return net != null && Number.isFinite(Number(net)) ? net : ''
      }
      case 'gross_weight':
        return line.gross_weight != null && Number.isFinite(Number(line.gross_weight)) ? line.gross_weight : ''
      case 'oldDustStoneGm':
        return line.oldDustStoneGm != null && Number.isFinite(Number(line.oldDustStoneGm))
          ? line.oldDustStoneGm
          : ''
      case 'oldExchangePct':
        return line.oldExchangePct != null && Number.isFinite(Number(line.oldExchangePct))
          ? line.oldExchangePct
          : ''
      case 'bags':
        return line.bags ?? ''
      case 'bag_wt':
        return line.bag_wt != null && Number.isFinite(Number(line.bag_wt)) ? line.bag_wt : ''
      case 'metal_slab_pct':
        return readMetalSlabPct(line, rateSlab)
      case 'purity':
        return line.purity != null && Number.isFinite(Number(line.purity)) ? line.purity : ''
      case 'wastage_pct':
        return billingWastageDisplay(line, rateSlab, goldSlabRShowMc)
      case 'ratePerGram':
        if (shouldUseWeightSilverNotMrp(line)) return line.ratePerGram ?? ''
        if (line.manualCategory === 'gift' || line.mrpMode) return ''
        return line.ratePerGram ?? ''
      case 'mc_rate':
        if (line.mcUserLocked && line.mc_rate != null && Number.isFinite(Number(line.mc_rate))) {
          return line.mc_rate
        }
        return billingMcDisplay(line, rateSlab, goldSlabRShowMc)
      case 'mc_rate_slab_r': {
        const k = mcSlabFieldForBillingSlab(rateSlab)
        const v = line[k]
        if (v != null && Number.isFinite(Number(v)) && Number(v) > 0) return v
        const catalog = erpCatalogMcPerUnit(line)
        const eff = erpEffectiveMcPerUnit(line, rateSlab, slabSettings)
        if (catalog > 0 && eff > 0 && Math.abs(eff - catalog) > 0.009) return eff
        return ''
      }
      case 'mc_type':
        return line.mc_type ?? ''
      case 'qty': {
        const estimatePcs = isOpenEstimateBillType(editingBillType)
          ? erpLineDisplayPcs(line, { estimate: true })
          : null
        if (line.manualCategory === 'gift' || line.mrpMode) {
          if (estimatePcs != null && estimatePcs > 0) return estimatePcs
          return line.qty != null && Number(line.qty) > 0 ? line.qty : ''
        }
        if (estimatePcs != null) return estimatePcs
        return line.qty ?? 1
      }
      case 'box_charges':
        return line.box_charges ?? 0
      case 'stone_charges':
        return line.stone_charges ?? 0
      case 'metal_type':
        if (line.manualCategory === 'gift' || line.mrpMode) return ''
        return normalizeErpBillMetalType(line)
      case 'fixed_price':
        return giftMrpFixedColumnDisplay(line, rateSlab, slabSettings)
      case 'fixed_price_r':
        if (erpSlabUsesWholesaleMetal(rateSlab)) return ''
        return line.fixed_price_r ?? ''
      case 'amount':
        return formatErpInr(line.lineTotalInr ?? 0)
      default:
        return ''
    }
  }

  const collapsedTableColsBase = visibleCollapsedBillTableCols(
    lines,
    tableCols,
    rateSlab,
    (line, key) => cellVal(line, key),
  )
  const collapsedTableCols =
    metalLedgerOn && ratesUnfixed
      ? collapsedTableColsBase.filter(
          (c) => !['ratePerGram', 'amount', 'fixed_price', 'fixed_price_r'].includes(c.key),
        )
      : collapsedTableColsBase
  const collapsedColWidth = equalCollapsedColWidthPct(collapsedTableCols.length)

  const cellInputDisplayValue = (lineKey: string, key: string, line: ErpBillLine): string => {
    const refKey = `${lineKey}-${key}`
    if (cellDrafts[refKey] !== undefined) return cellDrafts[refKey]
    const raw = cellVal(line, key)
    if (manualEditingCell === refKey) {
      if (raw === 0 || raw === '0') return ''
    }
    return String(raw ?? '')
  }

  const commitNumericCell = (
    idx: number,
    line: ErpBillLine,
    k: keyof ErpBillLine | 'metal_slab_pct',
    raw: string,
  ) => {
    const parsed = parseNumericCellValue(raw)
    if (k === 'metal_slab_pct') {
      const patch = patchMetalSlabPct(rateSlab, parsed)
      if (line.manualEntry) updateManualLine(idx, patch)
      else updateLine(idx, patch)
      return
    }
    if (k === 'mc_rate') {
      const patch: Partial<ErpBillLine> = { mc_rate: parsed, mcUserLocked: true }
      if (line.manualEntry) updateManualLine(idx, patch)
      else updateLine(idx, patch)
      return
    }
    if (k === 'purity') {
      setLines((prev) =>
        prev.map((l, i) => (i === idx ? remergeLinePricing({ ...l, purity: parsed }) : l)),
      )
      return
    }
    let storageKey: keyof ErpBillLine | 'metal_slab_pct' =
      k === 'mc_rate_slab_r' ? mcSlabFieldForBillingSlab(rateSlab) : k
    const patch: Partial<ErpBillLine> = {
      [storageKey]: parsed,
    } as Partial<ErpBillLine>
    if (k === 'weightGm') {
      patch.originalWeightGm = parsed
      patch.weightGm = parsed
    }
    if (k === 'ratePerGram') {
      patch.rateLocked = true
      if (raw.trim() === '') patch.ratePerGram = null
    }
    if (k === 'weightGm' && isOldExchangeManualLine(line)) {
      patch.originalWeightGm = parsed
      patch.weightGm = parsed
    }
    if (k === 'fixed_price') {
      if (line.manualCategory === 'shipping') {
        if (parsed != null) {
          patch.fixed_price = parsed
          patch.unitInr = parsed
          patch.mrpListPrice = parsed
        }
      } else if (line.mrpMode || line.manualCategory === 'gift') {
        if (parsed != null) {
          patch.mrpListPrice = parsed
          const slabPrice = giftMrpSlabPrice(parsed, rateSlab, slabSettings)
          patch.fixed_price = slabPrice
          patch.unitInr = slabPrice
          patch.mrpMode = true
        }
      } else if (isPiecePricedBillLine({ ...line, ...patch }) && parsed != null) {
        patch.unitInr = parsed
      }
    }
    if (k === 'qty' && (line.manualCategory === 'gift' || line.mrpMode) && parsed == null) {
      patch.qty = 0
    }
    if (line.manualEntry) {
      updateManualLine(idx, patch)
    } else {
      updateLine(idx, patch)
    }
  }

  const commitNumericCellRef = useRef(commitNumericCell)
  commitNumericCellRef.current = commitNumericCell

  const flushNumericDraft = useCallback(
    (lineKey: string, idx: number, line: ErpBillLine, k: keyof ErpBillLine | 'metal_slab_pct') => {
      const refKey = `${lineKey}-${String(k)}`
      const draft = cellDraftsRef.current[refKey]
      if (draft === undefined) return
      commitNumericCellRef.current(idx, line, k, draft)
      setCellDrafts((prev) => {
        const next = { ...prev }
        delete next[refKey]
        return next
      })
    },
    [],
  )

  const collapseManualRow = useCallback((idx: number) => {
    setLines((prev) =>
      prev.map((l, i) => (i === idx ? { ...l, manualEntryOpen: false } : l)),
    )
  }, [])

  const advanceBillField = useCallback(
    (lineKey: string, field: ManualBillGridField, line: ErpBillLine, idx: number) => {
      if (NUMERIC_EDIT_KEYS.includes(field)) {
        flushNumericDraft(lineKey, idx, line, field)
      }
      let workingLine = line
      if (line.manualEntry) {
        for (const k of [
          'gross_weight',
          'bags',
          'bag_wt',
          'qty',
          'fixed_price',
          'fixed_price_r',
          'metal_slab_pct',
        ] as const) {
          flushNumericDraft(lineKey, idx, line, k)
        }
        let merged = { ...line }
        for (const k of NUMERIC_EDIT_KEYS) {
          const refKey = `${lineKey}-${String(k)}`
          const draft = cellDraftsRef.current[refKey]
          if (draft === undefined) continue
          const parsed = parseNumericCellValue(draft)
          if (k === 'weightGm') {
            merged.weightGm = parsed
            merged.originalWeightGm = parsed
          } else if (k === 'metal_slab_pct') {
            Object.assign(merged, patchMetalSlabPct(rateSlab, parsed))
          } else {
            merged = { ...merged, [k]: parsed } as ErpBillLine
          }
        }
        const weightPatch = applyManualWeightPatch(merged, {})
        if (weightPatch.weightGm != null) {
          merged = { ...merged, ...weightPatch }
          updateManualLine(idx, weightPatch)
        }
        workingLine = merged
      }
      const nextKey = nextBillTableField(tableCols, String(field), workingLine, rateSlab)
      if (nextKey) {
        focusManualCell(lineKey, nextKey as ManualBillGridField)
        return
      }
      if (workingLine.manualCategory === 'old') {
        setManualFocus(null)
        collapseManualRow(idx)
        requestAnimationFrame(() => scanRef.current?.focus())
        return
      }
      if (
        workingLine.manualEntry &&
        !isGiftManualLine(workingLine) &&
        isManualArticlesOrJewelleryLine(workingLine) &&
        !isMcTypeSelected(workingLine.mc_type)
      ) {
        focusManualCell(lineKey, 'mc_type')
        return
      }
      setManualFocus(null)
      collapseManualRow(idx)
      requestAnimationFrame(() => scanRef.current?.focus())
    },
    [focusManualCell, tableCols, flushNumericDraft, collapseManualRow, updateManualLine, rateSlab],
  )

  if (!hydrated) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-sm text-[var(--color-jewelry-black,#1a1814)]/55">
        Loading billing…
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <PdfShareSheet open={pdfShareOpen} onOpenChange={setPdfShareOpen} payload={pdfSharePayload} minimal />
      <ErpSaveBillConfirmDialog
        open={saveConfirmOpen}
        onOpenChange={setSaveConfirmOpen}
        customerName={customerName}
        netTotal={resolveBillTotal('sale')}
        itemCount={lines.length}
        busy={saveBusy}
        isOfficialGst={isOfficialGstBill}
        customerGst={customerGst}
        defaultPlaceOfSupply={placeOfSupply || defaultPlaceOfSupply}
        metalLedgerOn={metalLedgerOn}
        ratesUnfixed={ratesUnfixed}
        onConfirm={(opts) => void confirmSaveBill(opts)}
      />
      <ErpLedgerBillSavedDialog
        open={ledgerSavedOpen}
        onOpenChange={setLedgerSavedOpen}
        billNumber={ledgerSavedMeta?.billNumber || ''}
        customerName={customerName}
        netTotal={resolveBillTotal('sale')}
        lane={ledgerSavedMeta?.lane || previewLane}
        onDone={onLedgerSavedDone}
      />
      <ErpBillSavedModal
        open={savedBillOpen}
        onOpenChange={setSavedBillOpen}
        bill={savedBill}
        pdfPayload={savedPdfPayload}
        defaultMobile={mobile}
        onDone={onSavedBillDone}
      />
      <ErpCameraScannerModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onScan={(code) => void scanWithCode(code)}
      />

      <Dialog open={soldStockOpen} onOpenChange={setSoldStockOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto border-rose-200 bg-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-rose-900">{soldStockTitle}</DialogTitle>
          </DialogHeader>
          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--color-jewelry-black,#1a1814)]/75">
            {soldStockMessage}
          </p>
          <DialogFooter>
            <button type="button" className={`${erpBtnPrimary} w-full`} onClick={() => setSoldStockOpen(false)}>
              OK
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {offlineMode || (offlinePending > 0 && exhibitionKitOnDevice) ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-[#1a1814]">
          <p>
            {offlineMode
              ? 'No network — scans and saves stay on this device until you merge.'
              : `${offlinePending} item(s) on this device waiting to merge after Wi-Fi.`}
          </p>
          <Link href={resellerErpModulePath('offline')} className="font-semibold text-emerald-800 underline">
            Exhibition / offline
          </Link>
        </div>
      ) : null}

      {combinedEstimateNumbers ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-[#1a1814]">
          <span className="font-semibold text-emerald-900">
            Combined bill from {combinedEstimateNumbers}
          </span>
          <span className="text-emerald-900/75">
            Save as a sales bill — all selected estimations will be marked billed together.
          </span>
          <Link
            href={resellerErpModulePath('estimations')}
            className="ml-auto text-xs font-semibold text-emerald-800 underline"
          >
            Back to estimations
          </Link>
        </div>
      ) : null}

      {editingBillNumber && String(editingBillStatus || '').toLowerCase() === 'billed' ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-4 shadow-sm sm:px-5">
          <p className="text-sm font-semibold text-amber-950">
            Estimate billed — {editingBillNumber}
          </p>
          <p className="mt-1 text-sm text-amber-950/80">
            This estimate is read-only. Products are shown for reference.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href={resellerErpModulePath('estimations')}
              className="inline-flex min-h-[40px] items-center rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-semibold text-amber-950"
            >
              Back to estimations
            </Link>
          </div>
        </div>
      ) : editingBillNumber ? (
        <div className="rounded-2xl border border-blue-200 bg-blue-50/90 px-4 py-4 shadow-sm sm:px-5">
          <p className="text-sm font-semibold text-blue-950">
            {isOpenEstimateBillType(editingBillType) ? 'Estimate open' : 'Bill open'} — {editingBillNumber}
          </p>
          {isOpenEstimateBillType(editingBillType) ? (
            <p className="mt-1 text-sm text-blue-950/75">
              Update the quote with <strong>Generate quote</strong>, or use <strong>Save bill</strong> to create a sales
              bill and mark this estimate as billed.
            </p>
          ) : (
            <p className="mt-1 text-sm text-blue-950/75">Changes update this bill — no new number.</p>
          )}
          <Link
            href={resellerErpModulePath('estimations')}
            className="mt-3 inline-flex min-h-[40px] items-center rounded-xl border border-blue-300 bg-white px-4 py-2 text-xs font-semibold text-blue-900"
          >
            Back to estimations
          </Link>
        </div>
      ) : null}

      {showRateEdit ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
          <div className={`${erpCardCls} w-full max-w-md`}>
            <h3 className="mb-3 text-sm font-semibold">Update rates for this bill</h3>
            <div className="grid gap-3">
              <label className="text-xs font-medium text-[var(--color-jewelry-black,#1a1814)]/60">
                Gold ₹/g
                <input className={`${erpInputCls} mt-1`} value={editGold} onChange={(e) => setEditGold(e.target.value)} />
              </label>
              <label className="text-xs font-medium text-[var(--color-jewelry-black,#1a1814)]/60">
                Silver ₹/g
                <input
                  ref={rateEditSilverRef}
                  className={`${erpInputCls} mt-1`}
                  value={editSilver}
                  onChange={(e) => setEditSilver(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      applyRateEdit()
                    }
                  }}
                />
              </label>
            </div>
            <div className="mt-4 flex gap-2">
              <button type="button" className={erpBtnPrimary} onClick={applyRateEdit}>
                Apply
              </button>
              <button
                type="button"
                className={erpBtnGhost}
                onClick={() => {
                  setShowRateEdit(false)
                  setPendingSlab(null)
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {showWholesaleModal ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
          <div className={`${erpCardCls} w-full max-w-md`}>
            <h3 className="mb-3 text-sm font-semibold">
              {pendingSlab
                ? `Slab ${slabLabel(pendingSlab, shopSlabSettings.labels)} — wholesale metal rate`
                : 'Edit wholesale metal rate'}
            </h3>
            <div className="grid gap-3">
              <label className="text-xs font-medium text-[var(--color-jewelry-black,#1a1814)]/60">
                Gold ₹/g
                <input className={`${erpInputCls} mt-1`} placeholder="e.g. 7200" value={modalWhGold} onChange={(e) => setModalWhGold(e.target.value)} />
              </label>
              <label className="text-xs font-medium text-[var(--color-jewelry-black,#1a1814)]/60">
                Silver ₹/g
                <input
                  ref={modalWhSilverRef}
                  className={`${erpInputCls} mt-1`}
                  placeholder="e.g. 220"
                  value={modalWhSilver}
                  onChange={(e) => setModalWhSilver(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      applyWholesaleSlab()
                    }
                  }}
                />
              </label>
            </div>
            <div className="mt-4 flex gap-2">
              <button type="button" className={erpBtnPrimary} onClick={applyWholesaleSlab}>
                {pendingSlab ? `Apply slab ${slabLabel(pendingSlab, shopSlabSettings.labels)}` : 'Apply wholesale rates'}
              </button>
              <button type="button" className={erpBtnGhost} onClick={() => { setShowWholesaleModal(false); setPendingSlab(null) }}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className={`${erpCardCls} py-3`}>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative sm:col-span-2 lg:col-span-2">
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              Customer
            </label>
            <input
              className={`${erpInputCls} py-2 text-sm`}
              placeholder="Search or type name"
              value={customerName || customerQ}
              onChange={(e) => {
                setCustomerName(e.target.value)
                setCustomerQ(e.target.value)
                setCustomerId(null)
                setCustomerSlabs([])
                setSelectedCustomer(null)
                setCustomerPickIdx(-1)
              }}
              onKeyDown={onCustomerKeyDown}
            />
            {customerQ.trim() && customers.length > 0 ? (
              <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white shadow-lg">
                {customers.slice(0, 8).map((c, i) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={`w-full px-3 py-2 text-left text-sm hover:bg-[var(--kc-accent,#c41e3a)]/[0.06] ${
                        customerPickIdx === i ? 'bg-[var(--kc-accent,#c41e3a)]/[0.08]' : ''
                      }`}
                      onMouseEnter={() => setCustomerPickIdx(i)}
                      onClick={() => selectCustomer(c)}
                    >
                      {c.name}
                      {c.mobile ? <span className="text-[var(--color-jewelry-black,#1a1814)]/45"> · {c.mobile}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              Mobile
            </label>
            <input className={`${erpInputCls} py-2 text-sm`} value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="10-digit" />
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              Slab
            </label>
            <select
              className={`${erpInputCls} py-2 text-sm`}
              value={slabSelectValue}
              onChange={(e) => onSlabChange(e.target.value as ErpRateSlab)}
            >
              {slabSelectOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col justify-end">
            <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              GST (3%)
            </span>
            <label
              className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 ${
                gstEnabled
                  ? 'border-emerald-300 bg-emerald-50/80'
                  : 'border-[var(--color-slate-700,#e8e4df)] bg-white'
              }`}
            >
              <input
                type="checkbox"
                className="size-4 accent-[var(--kc-accent,#c41e3a)]"
                checked={gstEnabled}
                onChange={(e) => setGstEnabled(e.target.checked)}
              />
              <span className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
                {gstEnabled ? 'On' : 'Off'}
              </span>
            </label>
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              Advance (₹)
            </label>
            <input
              className={`${erpInputCls} py-2 text-sm tabular-nums`}
              inputMode="decimal"
              value={advancePaidInr}
              onChange={(e) => setAdvancePaidInr(e.target.value.replace(/[^\d.]/g, ''))}
              placeholder="0"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              Collected (₹)
            </label>
            <input
              className={`${erpInputCls} py-2 text-sm tabular-nums`}
              inputMode="decimal"
              value={collectedAmountInr}
              readOnly={paymentMethod === 'mixed'}
              onChange={(e) => setCollectedAmountInr(e.target.value.replace(/[^\d.]/g, ''))}
              placeholder="Received"
              title={
                paymentMethod === 'mixed'
                  ? 'Auto total of Cash + Online + Card'
                  : 'Amount received from customer'
              }
            />
        </div>
          <div>
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              Balance (₹)
            </label>
            <div
              className={`${erpInputCls} flex min-h-[44px] items-center py-2 text-sm tabular-nums font-semibold ${
                discountSummary.balanceInr != null && discountSummary.balanceInr < 0
                  ? 'border-amber-400 bg-amber-50/80 text-amber-950'
                  : discountSummary.balanceInr != null && discountSummary.balanceInr > 0
                    ? 'border-emerald-300 bg-emerald-50/60 text-emerald-950'
                    : 'bg-white text-[#1a1814]'
              }`}
              style={{ color: '#1a1814', WebkitTextFillColor: '#1a1814' }}
              aria-live="polite"
              title="Net total minus collected — enter this in Discount to book the settlement"
            >
              {discountSummary.balanceInr != null
                ? discountSummary.balanceInr.toLocaleString('en-IN')
                : '—'}
            </div>
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              Discount (₹)
            </label>
            <input
              className={`${erpInputCls} py-2 text-sm tabular-nums`}
              inputMode="decimal"
              value={cashDiscountInr}
              onChange={(e) => setCashDiscountInr(e.target.value.replace(/[^\d.-]/g, ''))}
              placeholder="Confirm settlement"
              title="Type the balance amount here to apply cash discount in books"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              Payment
            </label>
            <select className={`${erpInputCls} py-2 text-sm`} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as ErpPaymentMethod)}>
              <option value="bank">Bank</option>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="gpay">GPay</option>
              <option value="card">Card</option>
              <option value="mixed">Mixed</option>
            </select>
          </div>
        </div>

        {paymentMethod === 'mixed' ? (
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <div>
              <label className="mb-0.5 block text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Cash (₹)</label>
              <input
                className={`${erpInputCls} py-2 text-sm tabular-nums`}
                inputMode="decimal"
                value={cashAmountInr}
                onChange={(e) => setCashAmountInr(e.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Online (₹)</label>
              <input
                className={`${erpInputCls} py-2 text-sm tabular-nums`}
                inputMode="decimal"
                value={onlineAmountInr}
                onChange={(e) => setOnlineAmountInr(e.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Card (₹)</label>
              <input
                className={`${erpInputCls} py-2 text-sm tabular-nums`}
                inputMode="decimal"
                value={cardAmountInr}
                onChange={(e) => setCardAmountInr(e.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
          </div>
        ) : null}

        {narrationRequired ? (
          <div className="mt-2 max-w-md">
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              Narration <span className="text-[var(--kc-accent,#c41e3a)]">*</span>
            </label>
            <ErpBillingSuggestField
              value={estimateNarration}
              placeholder="Search narration…"
              options={narrationOptions}
              preserveCase
              emptyText="No narrations — ask admin to add in Estimate narrations"
              onChange={setEstimateNarration}
              onCommit={setEstimateNarration}
            />
          </div>
        ) : null}

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={`${erpBtnGhost} min-h-[36px] px-2.5 py-1.5 text-xs`}
            onClick={() => setCustomerMoreOpen((o) => !o)}
          >
            {customerMoreOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            More
          </button>
        {customerName ? (
            <span className="truncate text-[11px] text-[var(--color-jewelry-black,#1a1814)]/70">
              {customerName} · Slab {rateSlab}
              {mobile ? ` · ${mobile}` : ''}
              {customerGst ? ` · GST ${customerGst}` : ''}
              </span>
              ) : null}
        </div>

        {customerMoreOpen ? (
          <div className="mt-2 grid gap-2 border-t border-[var(--color-slate-700,#e8e4df)] pt-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-0.5 block text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Address</label>
              <textarea className={`${erpInputCls} min-h-[52px] py-2 text-sm`} value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">PAN</label>
              <input className={`${erpInputCls} py-2 text-sm`} value={customerPan} onChange={(e) => setCustomerPan(e.target.value.toUpperCase())} />
            </div>
            <div className="sm:col-span-2">
              <ErpGstinFetchField
                value={customerGst}
                onChange={setCustomerGst}
                inputClassName={`${erpInputCls} py-2 text-sm`}
                label="GST no"
                onFetched={(d) => {
                  setCustomerGst(d.gstin)
                  if (d.name && !customerName.trim()) setCustomerName(d.name)
                  if (d.address) setAddress(d.address)
                  if (d.mobile && !mobile.trim()) setMobile(d.mobile)
                  if (d.pan) setCustomerPan(d.pan)
                  const pos = d.place_of_supply || matchGstStateName(d.state)
                  if (pos) setPlaceOfSupply(pos)
                }}
              />
            </div>
            {isOfficialGstBill ? (
              <div className="sm:col-span-2">
                <label className="mb-0.5 block text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Place of supply</label>
                <input className={`${erpInputCls} py-2 text-sm`} value={placeOfSupply} onChange={(e) => setPlaceOfSupply(e.target.value)} list="erp-billing-place-of-supply" />
                <datalist id="erp-billing-place-of-supply">
                  <option value="33 - Tamil Nadu" />
                  <option value="37 - Andhra Pradesh" />
                  <option value="29 - Karnataka" />
                </datalist>
              </div>
              ) : null}
            <div>
              <label className="mb-0.5 block text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Birthday</label>
              <ErpDateInput className={`${erpInputCls} py-2 text-sm`} value={customerBirthdate} onChange={setCustomerBirthdate} />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Anniversary</label>
              <ErpDateInput className={`${erpInputCls} py-2 text-sm`} value={customerAnniversary} onChange={setCustomerAnniversary} />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-0.5 block text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Notes</label>
              <input className={`${erpInputCls} py-2 text-sm`} value={customerNotes} onChange={(e) => setCustomerNotes(e.target.value)} />
            </div>
          </div>
        ) : null}

        <div className="mt-2 flex flex-wrap items-center gap-2">
          {quoteOutputMode === 'pdf' || quoteOutputMode === 'both' ? (
            <div className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)] px-3 py-2">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/50">
                PDF layout
              </span>
              {(['detailed', 'summary'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold capitalize ${
                    pdfLayoutMode === mode
                      ? 'bg-[var(--kc-accent,#c41e3a)] text-white'
                      : 'border border-[var(--color-slate-700,#e8e4df)] bg-white text-[var(--color-jewelry-black,#1a1814)]/75'
                  }`}
                  onClick={() => setPdfLayoutMode(mode)}
                >
                  {mode} estimate
                </button>
              ))}
            </div>
          ) : null}
          <button
            type="button"
            className={erpBtnGhost}
            disabled={customerSaveBusy || !(customerName || customerQ).trim()}
            title="Save customer details without saving the bill"
            onClick={() => void saveCustomerQuick()}
          >
            {customerSaveBusy ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />}
            {customerId ? 'Save customer' : '+ Customer'}
          </button>
          <button type="button" className={erpBtnGhost} onClick={resetBill}>
            <Receipt className="size-4" />
            New bill
          </button>
          <div className="relative">
            <div className="flex overflow-hidden rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white">
              <button
                type="button"
                className="inline-flex min-h-[44px] items-center gap-2 px-3 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)] disabled:opacity-60"
                disabled={saveBusy || lines.length === 0}
                onClick={() => void generateQuote()}
              >
                <FileText className="size-4" />
                {generateQuoteButtonLabel}
              </button>
              <button
                type="button"
                className="inline-flex min-h-[44px] items-center border-l border-[var(--color-slate-700,#e8e4df)] px-2 text-[var(--color-jewelry-black,#1a1814)]"
                aria-label="Choose estimate output"
                disabled={saveBusy || lines.length === 0}
                onClick={() => setQuoteMenuOpen((o) => !o)}
              >
                <ChevronDown className="size-4" />
              </button>
            </div>
            {quoteMenuOpen ? (
              <ul className="absolute right-0 z-30 mt-1 min-w-[14rem] overflow-hidden rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white shadow-lg">
                {slabREnabled && rateSlab === 'R' ? (
                  <>
                    <li>
                      <button
                        type="button"
                        className="w-full px-3 py-2.5 text-left text-sm text-[var(--color-jewelry-black,#1a1814)] hover:bg-[var(--kc-accent,#c41e3a)]/[0.06]"
                        onClick={() => {
                          setQuoteMenuOpen(false)
                          void generateQuote('epson')
                        }}
                      >
                        {workstation.estimatePrinterKind === 'sheet'
                          ? 'Epson sheet estimate (L3310)'
                          : 'Epson estimate'}
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        className="w-full px-3 py-2.5 text-left text-sm text-[var(--color-jewelry-black,#1a1814)] hover:bg-[var(--kc-accent,#c41e3a)]/[0.06]"
                        onClick={() => {
                          setQuoteMenuOpen(false)
                          void generateQuote('bills_banao')
                        }}
                      >
                        Bills Banao estimate
                      </button>
                    </li>
                  </>
                ) : null}
                <li>
                  <button
                    type="button"
                    className="w-full px-3 py-2.5 text-left text-sm text-[var(--color-jewelry-black,#1a1814)] hover:bg-[var(--kc-accent,#c41e3a)]/[0.06]"
                    onClick={() => {
                      setQuoteMenuOpen(false)
                      void generateQuote('pdf')
                    }}
                  >
                    PDF estimate
                  </button>
                </li>
                {slabREnabled && rateSlab === 'R' ? (
                  <li>
                    <button
                      type="button"
                      className="w-full px-3 py-2.5 text-left text-sm text-[var(--color-jewelry-black,#1a1814)] hover:bg-[var(--kc-accent,#c41e3a)]/[0.06]"
                      onClick={() => {
                        setQuoteMenuOpen(false)
                        void generateQuote('both')
                      }}
                    >
                      PDF + Epson
                    </button>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
          <button
            type="button"
            className={erpBtnPrimary}
            disabled={
              saveBusy ||
              lines.length === 0 ||
              (ratesUnfixed && !metalLedgerOn) ||
              !canSaveBill ||
              String(editingBillStatus || '').toLowerCase() === 'billed'
            }
            title={
              !canSaveBill
                ? 'Your ERP login cannot save sales bills — ask admin to enable Save bill'
                : String(editingBillStatus || '').toLowerCase() === 'billed'
                ? 'This estimation is already billed'
                : ratesUnfixed && !metalLedgerOn
                  ? 'Fix rates before saving a sales bill'
                  : ratesUnfixed && metalLedgerOn
                    ? 'Metal bill available without fixing rates; use Rate fix for Amount bill'
                    : undefined
            }
            onClick={() => {
              if (!canSaveBill) {
                alert('Your ERP login is not allowed to save sales bills. You can still create estimates.')
                return
              }
              if (String(editingBillStatus || '').toLowerCase() === 'billed') {
                alert('This estimation is already billed.')
                return
              }
              if (ratesUnfixed && !metalLedgerOn) {
                alert('Rates are unfixed. Fix rates or use Generate quote to save as an estimate.')
                return
              }
              setSaveConfirmOpen(true)
            }}
          >
            {saveBusy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            Save bill
          </button>
        </div>
        {!canSaveBill ? (
          <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
            Save bill is disabled for your ERP login. You can still use <strong>Generate quote</strong> for estimates.
          </p>
        ) : null}
        {ratesUnfixed && !metalLedgerOn ? (
          <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
            Rates are unfixed — sales bill save is disabled. Use <strong>Generate quote</strong> to save as a rate-unfix
            estimate.
          </p>
        ) : null}
      </div>

      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className={`${erpCardCls} border-blue-200/60 bg-blue-50/30`}>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-blue-900">Scanner</span>
              <button
                type="button"
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-blue-200 bg-white text-blue-700 shadow-sm transition hover:bg-blue-50"
                aria-label="Open camera scanner"
                disabled={scanBusy}
                onClick={() => setCameraOpen(true)}
              >
                <Camera className="size-4" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                ref={scanRef}
                className={erpInputCls}
                placeholder="Scan barcode…"
                value={scanCode}
                onChange={(e) => setScanCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void scan()
                }}
              />
              <button type="button" className={erpBtnGhost} disabled={scanBusy} onClick={() => void scan()}>
                {scanBusy ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
              </button>
            </div>
            <div className="mt-2">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-blue-900">
                Open estimate
              </p>
              <div className="flex gap-2">
                <input
                  className={erpInputCls}
                  placeholder="ESTIMATE-002"
                  value={estimateNoInput}
                  onChange={(e) => setEstimateNoInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void openEstimateByNumber()
                    }
                  }}
                />
                <button
                  type="button"
                  className={erpBtnGhost}
                  disabled={estimateLookupBusy}
                  onClick={() => void openEstimateByNumber()}
                >
                  {estimateLookupBusy ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />}
                </button>
              </div>
            </div>
            {(duplicateScanMsg || scanErrorMsg) ? (
              <div
                ref={duplicateBannerRef}
                tabIndex={0}
                role="alert"
                className={`mt-2 rounded-lg border px-2.5 py-2 text-[11px] outline-none ring-2 ${
                  scanErrorMsg
                    ? 'border-rose-300 bg-rose-50 text-rose-950 ring-rose-400/40'
                    : 'border-amber-300 bg-amber-50 text-amber-950 ring-amber-400/40'
                }`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') dismissScanBanner()
                }}
              >
                <p className="font-medium">{duplicateScanMsg || scanErrorMsg}</p>
                <button
                  type="button"
                  className={`mt-1 text-[10px] font-semibold uppercase tracking-wide underline ${
                    scanErrorMsg ? 'text-rose-800' : 'text-amber-800'
                  }`}
                  onClick={dismissScanBanner}
                >
                  OK · Enter
                </button>
              </div>
            ) : null}
          </div>

          <div className={erpCardCls}>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--color-jewelry-black,#1a1814)]">Current rates</span>
              <button type="button" className="text-[10px] font-semibold text-[var(--kc-accent,#c41e3a)]" onClick={() => setShowRateEdit(true)}>
                Update
              </button>
            </div>
            <ul className="space-y-1.5 text-xs">
              <li className="flex justify-between">
                <span className="text-[var(--color-jewelry-black,#1a1814)]/60">Gold</span>
                <span className="font-semibold tabular-nums">{formatErpInr(goldPerG)}/gm</span>
              </li>
              <li className="flex justify-between">
                <span className="text-[var(--color-jewelry-black,#1a1814)]/60">Silver</span>
                <span className="font-semibold tabular-nums">{formatErpInr(silverPerG)}/gm</span>
              </li>
            </ul>
            {erpSlabUsesWholesaleMetal(rateSlab) && (wholesaleGold || wholesaleSilver) ? (
              <div className="mt-2 space-y-1">
                <p className="text-[10px] text-emerald-700">
                Wholesale:
                {wholesaleGold ? ` Gold ${formatErpInr(wholesaleGold)}/g` : ''}
                {wholesaleGold && wholesaleSilver ? ' ·' : ''}
                {wholesaleSilver ? ` Silver ${formatErpInr(wholesaleSilver)}/g` : ''}
                </p>
                <button
                  type="button"
                  className="text-[10px] font-semibold text-[var(--kc-accent,#c41e3a)] underline"
                  onClick={openEditWholesale}
                >
                  Edit wholesale rates
                </button>
              </div>
            ) : erpSlabUsesWholesaleMetal(rateSlab) ? (
              <button
                type="button"
                className="mt-2 text-[10px] font-semibold text-[var(--kc-accent,#c41e3a)] underline"
                onClick={openEditWholesale}
              >
                Set wholesale rates
              </button>
            ) : null}
            {lines.length > 0 ? (
              metalLedgerOn ? (
                ratesUnfixed ? (
                  <button
                    type="button"
                    className="mt-3 w-full rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-2 text-[10px] font-semibold text-emerald-900 hover:bg-emerald-100/80"
                    onClick={rateFix}
                  >
                    Rate fix
                  </button>
                ) : (
                  <button
                    type="button"
                    className="mt-3 w-full rounded-lg border border-[var(--color-slate-700,#e8e4df)] px-2 py-2 text-[10px] font-semibold text-[var(--color-jewelry-black,#1a1814)]/70 hover:bg-[var(--color-slate-900,#faf8f4)]"
                    onClick={rateUnfix}
                  >
                    Rate unfix
                  </button>
                )
              ) : (
                <button
                  type="button"
                  className="mt-3 w-full rounded-lg border border-[var(--color-slate-700,#e8e4df)] px-2 py-2 text-[10px] font-semibold text-[var(--color-jewelry-black,#1a1814)]/70 hover:bg-[var(--color-slate-900,#faf8f4)]"
                  onClick={rateUnfix}
                >
                  Rate unfix
                </button>
              )
            ) : null}
          </div>
        </div>

        <div className={`${erpCardCls} overflow-visible p-0`}>
          <div className="flex items-center justify-between border-b border-[var(--color-slate-700,#e8e4df)] bg-blue-600 px-3 py-2.5 text-white">
            <span className="text-sm font-semibold">Scanned products</span>
            <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold">{lines.length} items</span>
          </div>

          <div className="max-h-[min(620px,calc(100vh-14rem))] overflow-y-auto">
            <table className="w-full table-fixed text-[11px] leading-snug">
              <colgroup>
                <col style={{ width: '2.25rem' }} />
                {collapsedTableCols.map((c) => (
                  <col key={c.key} style={{ width: collapsedColWidth }} />
                ))}
                <col style={{ width: '2.25rem' }} />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-[var(--color-slate-900,#faf8f4)] shadow-sm">
                <tr className="border-b border-[var(--color-slate-700,#e8e4df)] text-[var(--color-jewelry-black,#1a1814)]/60">
                  <th className="px-1 py-2 text-left">#</th>
                  {collapsedTableCols.map((c) => (
                    <th
                      key={c.key}
                      className="px-1 py-2 text-left font-semibold whitespace-normal break-words"
                    >
                      {c.label}
                    </th>
                  ))}
                  <th className="px-1 py-2" />
                </tr>
              </thead>
              <tbody>
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={collapsedTableCols.length + 2} className="px-4 py-12 text-center text-[var(--color-jewelry-black,#1a1814)]/45">
                      Scan a barcode, SH for gift items, or A / S / B / G / O for manual entry
                    </td>
                  </tr>
                ) : (
                  lines.map((line, idx) => {
                    const lineKey = line.code || line.barcode || `row-${idx}`
                    const catalog = line.invoice_item_name
                      ? billingCatalogs[line.invoice_item_name] || []
                      : []
                    const styleDraft = String(line.style_code || '')
                    const skuDraft = String(line.sku || '')
                    const stacked = !!line.manualEntry && line.manualEntryOpen === true
                    const gift = isGiftManualLine(line)
                    const nextAfterSku = 'name' as keyof ErpBillLine

                    if (stacked) {
                      return (
                        <ErpBillingStackedRow
                          key={lineKey}
                          line={line}
                          idx={idx}
                          lineKey={lineKey}
                          catalog={catalog}
                          highlight={
                            !!duplicateHighlightBarcode &&
                            lineBarcodeKey(line) === duplicateHighlightBarcode
                          }
                          manualFocus={manualFocus}
                          rowRef={(el) => {
                            rowRefs.current[idx] = el
                          }}
                          cellValue={(field) => {
                            if (NUMERIC_EDIT_KEYS.includes(field)) {
                              return cellInputDisplayValue(lineKey, String(field), line)
                            }
                            return String(cellVal(line, String(field)) ?? '')
                          }}
                          inputRef={(field, el) => {
                            manualCellRefs.current[`${lineKey}-${String(field)}`] = el
                          }}
                          onSkuChange={(v) => updateLine(idx, { sku: v || undefined })}
                          onStyleChange={(v) => updateLine(idx, { style_code: v || undefined })}
                          onSkuCommit={(sku, style) => {
                            void applyDesignDefaults(idx, style, sku, () => {
                              focusManualCell(lineKey, nextAfterSku)
                            })
                          }}
                          onStyleCommit={(style) => {
                            if (line.sku) {
                              void applyDesignDefaults(idx, style, String(line.sku), () => {
                                focusManualCell(lineKey, nextAfterSku)
                              })
                              return
                            }
                            updateLine(idx, { style_code: style })
                            focusManualCell(lineKey, 'sku')
                          }}
                          onProductChange={(name) => updateLine(idx, { name })}
                          onProductCommit={(name) => {
                            const product = findCatalogProduct(line.designProductCatalog, name)
                            applyCatalogProductSelection(idx, name, () => {
                              focusManualCell(
                                lineKey,
                                product ? nextFieldAfterCatalogProduct(product) : 'size',
                              )
                            })
                          }}
                          onSizeChange={(label) => updateLine(idx, { size: label || null })}
                          onSizeCommit={(label) => {
                            const product = findCatalogProduct(line.designProductCatalog, String(line.name || ''))
                            let patch: Partial<ErpBillLine> = { size: label || null }
                            if (product) {
                              patch = { ...patch, ...patchLineFromCatalogSize(line, product, label) }
                            } else {
                              const hit = (line.designSizeOptions || []).find((s) => s.size_label === label)
                              if (hit?.fixed_price_mrp != null && !shouldUseWeightSilverNotMrp(line)) {
                                const mrp = hit.fixed_price_mrp
                                const slabPrice = giftMrpSlabPrice(mrp, rateSlab, slabSettings)
                                patch = {
                                  ...patch,
                                  mrpListPrice: mrp,
                                  fixed_price: slabPrice,
                                  unitInr: slabPrice,
                                  mrpMode: true,
                                }
                              }
                            }
                            updateLine(idx, patch)
                            const nextField = product ? nextFieldAfterCatalogSize(product) : null
                            if (nextField && nextField !== 'size') {
                              focusManualCell(lineKey, nextField)
                            } else {
                              advanceBillField(lineKey, 'size', { ...line, ...patch }, idx)
                            }
                          }}
                          onNumericChange={(field, raw) => {
                            if (NUMERIC_EDIT_KEYS.includes(field as ManualBillGridField)) {
                              if (!isPartialDecimalInput(raw)) return
                              setCellDrafts((prev) => ({ ...prev, [`${lineKey}-${String(field)}`]: raw }))
                              return
                            }
                            updateLine(idx, { [field]: raw } as Partial<ErpBillLine>)
                          }}
                          onNumericBlur={(field) => {
                            if (NUMERIC_EDIT_KEYS.includes(field as ManualBillGridField)) {
                              flushNumericDraft(lineKey, idx, line, field)
                            }
                          }}
                          onAdvance={(field) => advanceBillField(lineKey, field, line, idx)}
                          onPatch={(patch) => {
                            let next = { ...patch }
                            const listMrp = Number(next.mrpListPrice ?? line.mrpListPrice ?? 0)
                            if (listMrp > 0 && !shouldUseWeightSilverNotMrp({ ...line, ...next })) {
                              const slabPrice = giftMrpSlabPrice(listMrp, rateSlab, slabSettings)
                              next = {
                                ...next,
                                mrpListPrice: listMrp,
                                fixed_price: slabPrice,
                                unitInr: slabPrice,
                                mrpMode: true,
                              }
                            }
                            if (line.manualEntry) updateManualLine(idx, next)
                            else updateLine(idx, next)
                          }}
                          onDelete={() => removeLineAt(idx)}
                          rateSlab={rateSlab}
                          slabSettings={slabSettings}
                          gstInvoiceItems={gstInvoiceItems}
                          tableColSpan={collapsedTableCols.length + 2}
                        />
                      )
                    }

                    return (
                    <tr
                      key={lineKey}
                      ref={(el) => {
                        rowRefs.current[idx] = el
                      }}
                      className={`border-b border-[var(--color-slate-700,#e8e4df)]/50 transition-colors ${
                        duplicateHighlightBarcode &&
                        lineBarcodeKey(line) === duplicateHighlightBarcode
                          ? 'bg-amber-100 ring-2 ring-amber-400 ring-inset'
                          : ''
                      } ${line.manualEntry ? 'bg-emerald-50/30' : ''}`}
                      onDoubleClick={() => {
                        if (line.manualEntry) updateLine(idx, { manualEntryOpen: true })
                      }}
                    >
                      <td className={`px-2 py-2 tabular-nums ${scannedProductsTextCls}`}>{idx + 1}</td>
                      {collapsedTableCols.map((col) => {
                        if (col.key === 'amount') {
                          return (
                            <td
                              key={col.key}
                              className="min-w-0 px-2 py-2 text-right font-semibold tabular-nums text-emerald-700"
                            >
                              {cellVal(line, col.key)}
                            </td>
                          )
                        }

                        if (line.manualEntry && col.key === 'style_code') {
                          const refKey = `${lineKey}-style_code`
                          return (
                            <td key={col.key} className="px-1 py-1">
                              <ErpBillingStyleSkuCell
                                value={styleDraft === '—' ? '' : styleDraft}
                                placeholder="Style…"
                                options={styleOptionsForCatalog(catalog, styleDraft)}
                                autoFocus={manualFocus?.lineKey === lineKey && manualFocus.field === 'style_code'}
                                inputRef={(el) => {
                                  manualCellRefs.current[refKey] = el
                                }}
                                onChange={(v) => updateLine(idx, { style_code: v || undefined })}
                                onCommit={(v) => {
                                  if (!v) return
                                  const style = v.trim().toUpperCase()
                                  if (line.sku) {
                                    void applyDesignDefaults(idx, style, String(line.sku), () => {
                                      focusManualCell(lineKey, 'name')
                                    })
                                    return
                                  }
                                  updateLine(idx, { style_code: style })
                                  focusManualCell(lineKey, 'sku')
                                }}
                              />
                            </td>
                          )
                        }

                        if (line.manualEntry && col.key === 'sku') {
                          const refKey = `${lineKey}-sku`
                          const skuOptions = uniqueSkusFromCatalog(catalog).map((x) => x.sku)
                          return (
                            <td key={col.key} className="px-1 py-1">
                              <ErpBillingStyleSkuCell
                                value={skuDraft === '—' ? '' : skuDraft}
                                placeholder="SKU…"
                                options={skuOptions}
                                autoFocus={manualFocus?.lineKey === lineKey && manualFocus.field === 'sku'}
                                inputRef={(el) => {
                                  manualCellRefs.current[refKey] = el
                                }}
                                onChange={(v) => updateLine(idx, { sku: v || undefined })}
                                onCommit={(v) => {
                                  if (!v) return
                                  const sku = v.trim().toUpperCase()
                                  const styleCode =
                                    findStyleForSku(catalog, sku) || String(line.style_code || '')
                                  if (!styleCode) {
                                    updateLine(idx, { sku })
                                    focusManualCell(lineKey, 'style_code')
                                    return
                                  }
                                  void applyDesignDefaults(idx, styleCode, sku, () => {
                                    focusManualCell(lineKey, 'name')
                                  })
                                }}
                              />
                            </td>
                          )
                        }

                        if (col.key === 'name' && line.designProductOptions?.length) {
                          const refKey = `${lineKey}-name`
                          return (
                            <td key={col.key} className="px-0.5 py-0.5">
                              <ErpBillingStyleSkuCell
                                value={String(line.name || '')}
                                placeholder="Product…"
                                options={line.designProductOptions.map((p) => p.name)}
                                autoFocus={manualFocus?.lineKey === lineKey && manualFocus.field === 'name'}
                                inputRef={(el) => {
                                  manualCellRefs.current[refKey] = el
                                }}
                                onChange={(v) => updateLine(idx, { name: v })}
                                onCommit={(name) => {
                                  const product = findCatalogProduct(line.designProductCatalog, name)
                                  applyCatalogProductSelection(idx, name, () => {
                                    focusManualCell(
                                      lineKey,
                                      product ? nextFieldAfterCatalogProduct(product) : 'size',
                                    )
                                  })
                                }}
                              />
                            </td>
                          )
                        }

                        if (col.key === 'size' && (line.designSizeOptions?.length ?? 0) > 0) {
                          const refKey = `${lineKey}-size`
                          const sizeOpts = line.designSizeOptions ?? []
                          return (
                            <td key={col.key} className="px-0.5 py-0.5">
                              <ErpBillingStyleSkuCell
                                value={String(line.size ?? '')}
                                placeholder="Size…"
                                options={sizeOpts.map((s) => s.size_label)}
                                autoFocus={manualFocus?.lineKey === lineKey && manualFocus.field === 'size'}
                                inputRef={(el) => {
                                  manualCellRefs.current[refKey] = el
                                }}
                                onChange={(label) => updateLine(idx, { size: label || null })}
                                onCommit={(label) => {
                                  const product = findCatalogProduct(
                                    line.designProductCatalog,
                                    String(line.name || ''),
                                  )
                                  let patch: Partial<ErpBillLine> = { size: label || null }
                                  if (product) {
                                    patch = { ...patch, ...patchLineFromCatalogSize(line, product, label) }
                                  } else {
                                    const hit = sizeOpts.find((s) => s.size_label === label)
                                    if (hit?.fixed_price_mrp != null) {
                                      const mrp = hit.fixed_price_mrp
                                      const slabPrice = giftMrpSlabPrice(mrp, rateSlab, slabSettings)
                                      patch = {
                                        ...patch,
                                        mrpListPrice: mrp,
                                        fixed_price: slabPrice,
                                        unitInr: slabPrice,
                                        mrpMode: true,
                                      }
                                    }
                                  }
                                  updateLine(idx, patch)
                                  const nextField = product ? nextFieldAfterCatalogSize(product) : null
                                  if (nextField && nextField !== 'size') {
                                    focusManualCell(lineKey, nextField)
                                  } else {
                                    advanceBillField(lineKey, 'size', { ...line, ...patch }, idx)
                                  }
                                }}
                              />
                            </td>
                          )
                        }

                        if (col.key === 'box_charges' && (line.designBoxOptions?.length ?? 0) >= 2) {
                          const refKey = `${lineKey}-box_charges`
                          return (
                            <td key={col.key} className="px-0.5 py-0.5">
                              <ErpBillingStyleSkuCell
                                value={line.packaging_label || ''}
                                placeholder="Box…"
                                options={(line.designBoxOptions ?? []).map((o) => o.label)}
                                autoFocus={
                                  manualFocus?.lineKey === lineKey && manualFocus.field === 'box_charges'
                                }
                                inputRef={(el) => {
                                  manualCellRefs.current[refKey] = el
                                }}
                                onChange={(v) => {
                                  if (!v.trim()) {
                                    updateLine(idx, { packaging_label: null, box_charges: 0 })
                                    return
                                  }
                                  updateLine(idx, { packaging_label: v })
                                }}
                                onCommit={(label) => {
                                  if (!label.trim()) {
                                    updateLine(idx, { packaging_label: null, box_charges: 0 })
                                    return
                                  }
                                  const hit = findDesignOptionLabel(line.designBoxOptions, label)
                                  const wt = Number(line.weightGm ?? line.originalWeightGm ?? 0) || 0
                                  const patch: Partial<ErpBillLine> = {
                                    packaging_label: hit?.label ?? label,
                                    box_charges: hit?.box_charges ?? 0,
                                  }
                                  if (line.mrpMode || wt <= 0) {
                                    if (hit?.fixed_price != null) {
                                      const list = hit.fixed_price
                                      const slabPrice = giftMrpSlabPrice(list, rateSlab, slabSettings)
                                      patch.fixed_price = slabPrice
                                      patch.unitInr = slabPrice
                                      patch.mrpListPrice = list
                                    }
                                  }
                                  updateLine(idx, patch)
                                  advanceBillField(lineKey, 'box_charges', { ...line, ...patch }, idx)
                                }}
                              />
                            </td>
                          )
                        }

                        if (col.key === 'stone_charges' && !lineHasFinishPicker(line)) {
                          return (
                            <td
                              key={col.key}
                              className="px-1 py-1 text-center text-[11px] text-[var(--color-jewelry-black,#1a1814)]/40"
                            >
                              —
                            </td>
                          )
                        }

                        if (col.key === 'stone_charges' && lineHasFinishPicker(line)) {
                          const refKey = `${lineKey}-stone_charges`
                          return (
                            <td key={col.key} className="px-0.5 py-0.5">
                              <ErpBillingStyleSkuCell
                                value={line.finish_label || ''}
                                placeholder="GP / Standard…"
                                options={(line.designFinishOptions ?? []).map((o) => o.label)}
                                autoFocus={
                                  manualFocus?.lineKey === lineKey && manualFocus.field === 'stone_charges'
                                }
                                inputRef={(el) => {
                                  manualCellRefs.current[refKey] = el
                                }}
                                onChange={(v) => {
                                  if (!v.trim()) {
                                    updateLine(idx, {
                                      finish_label: null,
                                      stone_charges: 0,
                                      fixed_price: null,
                                      unitInr: null,
                                      mrpListPrice: null,
                                    })
                                    return
                                  }
                                  updateLine(idx, { finish_label: v })
                                }}
                                onCommit={(label) => {
                                  if (!label.trim()) {
                                    updateLine(idx, {
                                      finish_label: null,
                                      stone_charges: 0,
                                      fixed_price: null,
                                      unitInr: null,
                                      mrpListPrice: null,
                                    })
                                    return
                                  }
                                  const hit = findDesignOptionLabel(line.designFinishOptions, label)
                                  const list = Number(hit?.fixed_price ?? 0)
                                  const slabPrice =
                                    list > 0 ? giftMrpSlabPrice(list, rateSlab, slabSettings) : null
                                  const patch: Partial<ErpBillLine> = {
                                    finish_label: hit?.label ?? label,
                                    stone_charges: hit?.stone_charges ?? 0,
                                    fixed_price: slabPrice,
                                    unitInr: slabPrice,
                                    mrpListPrice: list > 0 ? list : null,
                                    mrpMode: list > 0 ? true : line.mrpMode,
                                  }
                                  updateLine(idx, patch)
                                  focusManualCell(lineKey, 'qty')
                                }}
                              />
                            </td>
                          )
                        }

                        if (
                          col.key === 'fixed_price_r' &&
                          !isManualGridFieldVisible('fixed_price_r', line, rateSlab)
                        ) {
                          return (
                            <td
                              key={col.key}
                              className="px-1 py-1 text-center text-[11px] text-[var(--color-jewelry-black,#1a1814)]/40"
                            >
                              —
                            </td>
                          )
                        }

                        if (col.key === 'mc_type') {
                          const mcVal = normalizeMcTypeInput(line.mc_type) ?? String(line.mc_type || '')
                          return (
                            <td
                              key={col.key}
                              className={`px-1 py-1 text-[11px] ${scannedProductsInputTextCls}`}
                            >
                              {mcVal || '—'}
                            </td>
                          )
                        }

                        if ('edit' in col && col.edit) {
                          const k = col.key as ManualBillGridField
                          const goldSlabRMcReadOnly =
                            isGoldSlabRLine(line, rateSlab) && k === 'mc_rate'
                          const mcHint = k === 'mc_rate' ? billingMcDiscountHint(line, rateSlab, goldSlabRShowMc) : null
                          const refKey = `${lineKey}-${String(k)}`
                          const isManualFocused = manualFocus?.lineKey === lineKey && manualFocus.field === k
                          const isNumericField = NUMERIC_EDIT_KEYS.includes(k)
                          const tagPcsEstimateReadOnly =
                            k === 'qty' &&
                            isOpenEstimateBillType(editingBillType) &&
                            erpLineTagPcs(line) != null
                          return (
                            <td key={col.key} className="px-1 py-1">
                              <input
                                ref={(el) => {
                                  manualCellRefs.current[refKey] = el
                                }}
                                autoFocus={isManualFocused}
                                type="text"
                                inputMode={isNumericField ? 'decimal' : 'text'}
                                className={`w-full min-w-0 rounded border px-1 py-1 tabular-nums text-[11px] ${
                                  line.manualEntry
                                    ? `border-emerald-300 bg-white ${scannedProductsInputTextCls}`
                                    : `border-[var(--color-slate-700,#e8e4df)] bg-white ${scannedProductsInputTextCls}`
                                } ${goldSlabRMcReadOnly ? 'bg-[var(--color-slate-900,#faf8f4)] text-[var(--color-jewelry-black,#1a1814)]/80' : ''}`}
                                readOnly={goldSlabRMcReadOnly || tagPcsEstimateReadOnly}
                                title={
                                  tagPcsEstimateReadOnly
                                    ? 'Tag PCS (for quote only). Billing still counts 1 piece.'
                                    : goldSlabRMcReadOnly
                                      ? mcHint || 'Slab R gold — MC from catalogue (edit MC column on manual rows)'
                                      : undefined
                                }
                                value={
                                  isNumericField
                                    ? cellInputDisplayValue(lineKey, String(k), line)
                                    : String(cellVal(line, col.key) ?? '')
                                }
                                onFocus={() => {
                                  setManualEditingCell(refKey)
                                  if (isNumericField) {
                                    const current = cellVal(line, String(k))
                                    setCellDrafts((prev) => ({
                                      ...prev,
                                      [refKey]:
                                        prev[refKey] ??
                                        (current === 0 || current === '0' ? '' : String(current ?? '')),
                                    }))
                                  }
                                }}
                                onBlur={() => {
                                  if (manualEditingCell === refKey) setManualEditingCell(null)
                                  if (isNumericField) {
                                    const draft = cellDraftsRef.current[refKey]
                                    if (draft !== undefined) {
                                      commitNumericCell(idx, line, k, draft)
                                      setCellDrafts((prev) => {
                                        const next = { ...prev }
                                        delete next[refKey]
                                        return next
                                      })
                                    }
                                  }
                                }}
                                onChange={(e) => {
                                  if (goldSlabRMcReadOnly) return
                                  const v = e.target.value
                                  if (isNumericField) {
                                    if (!isPartialDecimalInput(v)) return
                                    setCellDrafts((prev) => ({ ...prev, [refKey]: v }))
                                    return
                                  }
                                  const patch: Partial<ErpBillLine> = {
                                    [k]: v || null,
                                  } as Partial<ErpBillLine>
                                  if (line.manualEntry) {
                                    updateManualLine(idx, patch)
                                  } else {
                                  updateLine(idx, patch)
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault()
                                    advanceBillField(lineKey, k, line, idx)
                                  } else if (e.key === 'Tab' && !e.shiftKey) {
                                    e.preventDefault()
                                    advanceBillField(lineKey, k, line, idx)
                                  }
                                }}
                              />
                              {mcHint ? (
                                <p className="mt-0.5 max-w-[88px] text-[9px] leading-tight text-emerald-700">
                                  {mcHint}
                                </p>
                              ) : null}
                            </td>
                          )
                        }

                        if (
                          !line.manualEntry &&
                          col.key === 'metal_slab_pct' &&
                          !isPiecePricedBillLine(line) &&
                          !isOldExchangeManualLine(line)
                        ) {
                          const k = 'metal_slab_pct' as const
                          const refKey = `${lineKey}-${col.key}`
                          return (
                            <td key={col.key} className="px-1 py-1">
                              <input
                                ref={(el) => {
                                  manualCellRefs.current[refKey] = el
                                }}
                                type="text"
                                inputMode="decimal"
                                className={`w-full min-w-0 rounded border border-[var(--color-slate-700,#e8e4df)] bg-white px-1 py-1 tabular-nums text-[11px] ${scannedProductsInputTextCls} outline-none focus:border-[var(--kc-accent,#c41e3a)]/50`}
                                value={cellInputDisplayValue(lineKey, col.key, line)}
                                onFocus={() => {
                                  setManualEditingCell(refKey)
                                  const current = cellVal(line, col.key)
                                  setCellDrafts((prev) => ({
                                    ...prev,
                                    [refKey]:
                                      prev[refKey] ??
                                      (current === 0 || current === '0' ? '' : String(current ?? '')),
                                  }))
                                }}
                                onBlur={() => {
                                  if (manualEditingCell === refKey) setManualEditingCell(null)
                                  const draft = cellDraftsRef.current[refKey]
                                  if (draft !== undefined) {
                                    commitNumericCell(idx, line, k, draft)
                                    setCellDrafts((prev) => {
                                      const next = { ...prev }
                                      delete next[refKey]
                                      return next
                                    })
                                  }
                                }}
                                onChange={(e) => {
                                  const v = e.target.value
                                  if (!isPartialDecimalInput(v)) return
                                  setCellDrafts((prev) => ({ ...prev, [refKey]: v }))
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                                    e.preventDefault()
                                    advanceBillField(lineKey, k, line, idx)
                                  }
                                }}
                              />
                            </td>
                          )
                        }

                        if (
                          !line.manualEntry &&
                          (col.key === 'wastage_pct' || col.key === 'ratePerGram') &&
                          String(line.metal_type || '').toLowerCase().startsWith('gold') &&
                          !isPiecePricedBillLine(line) &&
                          !isOldExchangeManualLine(line) &&
                          (Number(line.weightGm ?? line.originalWeightGm ?? 0) || 0) > 0
                        ) {
                          const k = col.key as 'wastage_pct' | 'ratePerGram'
                          const refKey = `${lineKey}-${col.key}`
                          return (
                            <td key={col.key} className="px-1 py-1">
                              <input
                                ref={(el) => {
                                  manualCellRefs.current[refKey] = el
                                }}
                                type="text"
                                inputMode="decimal"
                                className={`w-full min-w-0 rounded border border-[var(--color-slate-700,#e8e4df)] bg-white px-1 py-1 tabular-nums text-[11px] ${scannedProductsInputTextCls} outline-none focus:border-[var(--kc-accent,#c41e3a)]/50`}
                                value={cellInputDisplayValue(lineKey, col.key, line)}
                                onFocus={() => {
                                  setManualEditingCell(refKey)
                                  const current = cellVal(line, col.key)
                                  setCellDrafts((prev) => ({
                                    ...prev,
                                    [refKey]:
                                      prev[refKey] ??
                                      (current === 0 || current === '0' ? '' : String(current ?? '')),
                                  }))
                                }}
                                onBlur={() => {
                                  if (manualEditingCell === refKey) setManualEditingCell(null)
                                  const draft = cellDraftsRef.current[refKey]
                                  if (draft !== undefined) {
                                    commitNumericCell(idx, line, k, draft)
                                    setCellDrafts((prev) => {
                                      const next = { ...prev }
                                      delete next[refKey]
                                      return next
                                    })
                                  }
                                }}
                                onChange={(e) => {
                                  const v = e.target.value
                                  if (!isPartialDecimalInput(v)) return
                                  setCellDrafts((prev) => ({ ...prev, [refKey]: v }))
                                }}
                              />
                            </td>
                          )
                        }

                        const display = String(cellVal(line, col.key) ?? '')
                        return (
                          <td
                            key={col.key}
                            title={display}
                            className={`min-w-0 whitespace-normal break-words px-2 py-1.5 text-left align-top tabular-nums ${scannedProductsTextCls}`}
                          >
                            {display}
                          </td>
                        )
                      })}
                      <td className="px-2 py-2">
                        <button type="button" className="text-rose-500" onClick={() => removeLineAt(idx)}>
                          <X className="size-4" />
                        </button>
                      </td>
                    </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {lines.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 border-t border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)] px-4 py-3 sm:grid-cols-3 lg:grid-cols-7">
              <div>
                <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Items</p>
                <p className="font-semibold">{totals.count}</p>
              </div>
              {totals.goldWeightGm > 0 && totals.silverWeightGm > 0 ? (
                <>
                  <div>
                    <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Gold weight</p>
                    <p className="font-semibold tabular-nums text-amber-800">
                      {formatPdfFooterWeightGm(
                        metalLedgerLiteFooter && metalLedgerLiteTotals
                          ? pdfFooterWeightByMetal(lines, ratesUnfixed, rateSlab).goldGm
                          : totals.goldWeightGm,
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Silver weight</p>
                    <p className="font-semibold tabular-nums text-slate-700">
                      {formatPdfFooterWeightGm(
                        metalLedgerLiteFooter && metalLedgerLiteTotals
                          ? pdfFooterWeightByMetal(lines, ratesUnfixed, rateSlab).silverGm
                          : totals.silverWeightGm,
                      )}
                    </p>
                  </div>
                </>
              ) : (
                <div>
                  <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">
                    {totals.goldWeightGm > 0 ? 'Gold weight' : totals.silverWeightGm > 0 ? 'Silver weight' : 'Total weight'}
                  </p>
                  <p className="font-semibold tabular-nums text-blue-700">
                    {formatPdfFooterWeightGm(
                      metalLedgerLiteFooter && metalLedgerLiteTotals
                        ? metalLedgerLiteTotals.weightGm
                        : totals.goldWeightGm > 0
                          ? totals.goldWeightGm
                          : totals.silverWeightGm > 0
                            ? totals.silverWeightGm
                            : totals.weight,
                    )}
                  </p>
                </div>
              )}
              {metalLedgerLiteFooter && metalLedgerLiteTotals ? (
                <>
                  <div className="col-span-2 sm:col-span-1">
                    <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">MC amount</p>
                    <p className="font-semibold tabular-nums text-emerald-800">
                      {formatErpInr(metalLedgerLiteTotals.mcInr)}
                    </p>
                  </div>
                  {effectiveGstEnabled ? (
                    <div>
                      <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">
                        GST ({metalLedgerLiteTotals.gstPct}%)
                      </p>
                      <p className="font-semibold tabular-nums text-blue-700">
                        {formatErpInr(metalLedgerLiteTotals.gstInr)}
                      </p>
                    </div>
                  ) : null}
                  <div className="col-span-2 sm:col-span-1">
                    <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Net total</p>
                    <p className="rounded-xl bg-emerald-600 px-3 py-1.5 text-center text-sm font-bold tabular-nums text-white">
                      {formatErpInr(metalLedgerLiteTotals.roundedTotal)}
                    </p>
                  </div>
                </>
              ) : (
                <>
              <div>
                <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Subtotal</p>
                <p className="font-semibold tabular-nums">{formatErpInr(totals.subtotal)}</p>
              </div>
              {effectiveGstEnabled ? (
                <div>
                  <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">GST (3%)</p>
                  <p className="font-semibold tabular-nums text-blue-700">{formatErpInr(totals.gst)}</p>
                </div>
              ) : (
                <div>
                  <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">GST</p>
                  <p className="font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]/45">Off</p>
                </div>
              )}
                </>
              )}
              {!metalLedgerLiteFooter && (parsedAdvance > 0 || advancePaidInr.trim()) ? (
                <>
                  <div>
                    <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Advance paid</p>
                    <p className="font-semibold tabular-nums text-emerald-700">{formatErpInr(parsedAdvance)}</p>
                  </div>
                  {parsedAdvance > 0 ? (
                  <div>
                    <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Amount to pay</p>
                    <p className="font-semibold tabular-nums text-amber-800">{formatErpInr(balanceDue)}</p>
                  </div>
                  ) : null}
                </>
              ) : null}
              {discountSummary.balanceInr != null && discountSummary.balanceInr !== 0 ? (
                <div>
                  <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Balance</p>
                  <p className="font-semibold tabular-nums text-amber-800">
                    {formatErpInr(discountSummary.balanceInr)}
                  </p>
                </div>
              ) : null}
              {!metalLedgerLiteFooter && parsedCollected != null ? (
                <div>
                  <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Collected</p>
                  <p className="font-semibold tabular-nums">{formatErpInr(parsedCollected)}</p>
                </div>
              ) : null}
              {!metalLedgerLiteFooter ? (
                <div className="col-span-2 sm:col-span-1">
                  <p className="text-[10px] uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Net total</p>
                  <p className="rounded-xl bg-emerald-600 px-3 py-1.5 text-center text-sm font-bold tabular-nums text-white">
                    {formatErpInr(displayNetTotalInr)}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
