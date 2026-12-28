import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
import { normalizeMcTypeInput } from '@/lib/erp-mc-type-field'
import {
  normalizeMetalSlabPctForUiStorage,
} from '@/lib/erp-metal-slab-field'
import {
  applyCustomerSlabToLine,
  customerMcForSlab,
  customerWastageForSlab,
  isGiftStockSkuLine,
  type CustomerSlabRow,
} from '@/lib/erp-customer-slab'

export type DesignMasterDefaults = Record<string, unknown>

function numFrom(d: DesignMasterDefaults, k: string): number | null {
  const v = d[k]
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Customer slab field wins only when set; else design master; else keep line. */
function pickField(
  customer: CustomerSlabRow | null,
  customerKey: keyof CustomerSlabRow,
  design: DesignMasterDefaults,
  designKey: string,
  line: ErpBillLine,
  lineKey: keyof ErpBillLine,
): number | null | undefined {
  const cv = customer?.[customerKey]
  if (cv != null && Number.isFinite(Number(cv))) return Number(cv)
  const dv = numFrom(design, designKey)
  if (dv != null) return dv
  const lv = line[lineKey]
  if (lv != null && Number.isFinite(Number(lv))) return Number(lv)
  return lv as number | null | undefined
}

export function designMcForSlab(
  defaults: DesignMasterDefaults | null,
  rateSlab?: string | null,
): number | null {
  if (!defaults) return null
  const s = String(rateSlab || '').trim().toUpperCase()
  const key =
    s === 'R1'
      ? 'mc_rate_slab_r1'
      : s === 'W'
        ? 'mc_rate_slab_w'
        : s === 'F'
          ? 'mc_rate_slab_f'
          : s === 'R' || s === 'Q'
            ? 'mc_rate_slab_r'
            : 'mc_rate'
  return numFrom(defaults, key) ?? numFrom(defaults, 'mc_rate')
}

function metalBucket(raw: unknown): 'gold' | 'silver' | '' {
  const s = String(raw || '').toLowerCase()
  if (s.includes('gold')) return 'gold'
  if (s.includes('silver')) return 'silver'
  return ''
}

/** Scanned stock keeps its own metal. Design master must not turn a silver tag into gold. */
export function isStockMetalLockedLine(
  line: Pick<ErpBillLine, 'manualEntry' | 'stock_piece_id' | 'barcode' | 'metal_type'>,
): boolean {
  if (line.manualEntry) return false
  if (line.stock_piece_id != null) return true
  return Boolean(String(line.barcode || '').trim()) && Boolean(metalBucket(line.metal_type))
}

/** Manual S / GJ / A / B lines lock metal + invoice item — Design Master must not flip them. */
export function isManualMetalLockedLine(line: Pick<ErpBillLine, 'manualEntry' | 'manualCategory'>): boolean {
  if (!line.manualEntry) return false
  const cat = String(line.manualCategory || '')
  return (
    cat === 'jewellery' ||
    cat === 'gold_jewellery' ||
    cat === 'gold_articles' ||
    cat === 'articles' ||
    cat === 'bullion'
  )
}

export function lockedManualMetalType(
  line: Pick<ErpBillLine, 'manualCategory' | 'metal_type'>,
): string | null {
  const cat = String(line.manualCategory || '')
  if (cat === 'gold_jewellery' || cat === 'gold_articles') return 'gold'
  if (cat === 'jewellery' || cat === 'articles' || cat === 'bullion') return 'silver'
  const m = String(line.metal_type || '').toLowerCase()
  if (m.includes('gold')) return 'gold'
  if (m.includes('silver')) return 'silver'
  return null
}

export function mergeDesignMasterIntoBillLine(
  line: ErpBillLine,
  defaults: DesignMasterDefaults | null,
  customerRow: CustomerSlabRow | null,
  rateSlab?: string | null,
): ErpBillLine {
  if (!defaults && !customerRow) return line
  const stockLocked = isStockMetalLockedLine(line)
  const giftStockSnap =
    stockLocked && isGiftStockSkuLine(line)
      ? {
          name: String(line.name || '').trim(),
          wastage_pct: line.wastage_pct,
          mc_rate: line.mc_rate,
          mc_rate_slab_r: line.mc_rate_slab_r,
          mc_rate_slab_r1: line.mc_rate_slab_r1,
          mc_rate_slab_w: line.mc_rate_slab_w,
          mc_rate_slab_f: line.mc_rate_slab_f,
          mc_type: line.mc_type,
        }
      : null
  const stockMetal = stockLocked ? metalBucket(line.metal_type) : ''
  const defaultsMetal = defaults ? metalBucket(defaults.metal_type) : ''
  const defaultsOk = !stockLocked || !defaultsMetal || defaultsMetal === stockMetal
  const safeDefaults = defaultsOk ? defaults : null
  if (!safeDefaults && !customerRow) return line
  if (!safeDefaults) {
    return applyCustomerSlabToLine(line, customerRow, rateSlab)
  }
  defaults = safeDefaults
  const metalLocked = isManualMetalLockedLine(line) || stockLocked
  const lockedMetal = isManualMetalLockedLine(line)
    ? lockedManualMetalType(line)
    : stockLocked
      ? stockMetal || String(line.metal_type || '')
      : null
  const catalogMc = numFrom(defaults, 'mc_rate') ?? line.mc_rate_catalog ?? line.mc_rate
  const stockLabelName = stockLocked ? String(line.name || '').trim() : ''
  const productName =
    stockLabelName ||
    String(defaults.product_name || '').trim() ||
    (Array.isArray(defaults.product_names) &&
    defaults.product_names.length === 1 &&
    typeof defaults.product_names[0] === 'object' &&
    defaults.product_names[0] != null
      ? String((defaults.product_names[0] as { name?: string }).name || '').trim()
      : '') ||
    line.name
  const customerWast = customerWastageForSlab(customerRow, rateSlab)
  const merged: ErpBillLine = {
    ...line,
    name: productName || line.name,
    purity: (() => {
      const stockPurity =
        line.purity != null && Number.isFinite(Number(line.purity)) && Number(line.purity) > 0
          ? Number(line.purity)
          : null
      if (stockPurity != null && (line.stock_piece_id != null || String(line.barcode || '').trim())) {
        return stockPurity
      }
      if (
        isManualMetalLockedLine(line) &&
        stockPurity != null &&
        metalBucket(line.metal_type) === 'gold'
      ) {
        return stockPurity
      }
      return (numFrom(defaults, 'purity') ?? line.purity) as number | null | undefined
    })(),
    metal_type: lockedMetal
      ? lockedMetal
      : String(defaults.metal_type || line.metal_type || 'silver'),
    wastage_pct: (() => {
      if (stockLocked) {
        const sw = line.wastage_pct
        if (sw != null && Number.isFinite(Number(sw))) return Number(sw)
      }
      return (customerWast != null
        ? customerWast
        : pickField(null, 'wastage_pct', defaults, 'wastage_pct', line, 'wastage_pct')) as
        | number
        | null
        | undefined
    })(),
    mc_rate: line.mcUserLocked
      ? line.mc_rate
      : (customerMcForSlab(customerRow, rateSlab) ??
          designMcForSlab(defaults, rateSlab) ??
          (numFrom(defaults, 'mc_rate') as number | null | undefined) ??
          line.mc_rate),
    mc_rate_catalog: catalogMc ?? line.mc_rate_catalog,
    mc_type:
      normalizeMcTypeInput(customerRow?.mc_type) ??
      normalizeMcTypeInput(defaults.mc_type) ??
      line.mc_type,
    mc_rate_slab_r: pickField(
      customerRow,
      'mc_rate_slab_r',
      defaults,
      'mc_rate_slab_r',
      line,
      'mc_rate_slab_r',
    ) as number | null | undefined,
    mc_rate_slab_r1: pickField(
      customerRow,
      'mc_rate_slab_r1',
      defaults,
      'mc_rate_slab_r1',
      line,
      'mc_rate_slab_r1',
    ) as number | null | undefined,
    mc_rate_slab_w: pickField(
      customerRow,
      'mc_rate_slab_w',
      defaults,
      'mc_rate_slab_w',
      line,
      'mc_rate_slab_w',
    ) as number | null | undefined,
    mc_rate_slab_f: pickField(
      customerRow,
      'mc_rate_slab_f',
      defaults,
      'mc_rate_slab_f',
      line,
      'mc_rate_slab_f',
    ) as number | null | undefined,
    metal_slab_r_pct:
      normalizeMetalSlabPctForUiStorage(
        pickField(customerRow, 'metal_slab_r_pct', defaults, 'metal_slab_r_pct', line, 'metal_slab_r_pct') as
          | number
          | null,
      ) ?? line.metal_slab_r_pct,
    metal_slab_r1_pct:
      normalizeMetalSlabPctForUiStorage(
        pickField(customerRow, 'metal_slab_r1_pct', defaults, 'metal_slab_r1_pct', line, 'metal_slab_r1_pct') as
          | number
          | null,
      ) ?? line.metal_slab_r1_pct,
    metal_slab_w_pct:
      normalizeMetalSlabPctForUiStorage(
        pickField(customerRow, 'metal_slab_w_pct', defaults, 'metal_slab_w_pct', line, 'metal_slab_w_pct') as
          | number
          | null,
      ) ?? line.metal_slab_w_pct,
    metal_slab_f_pct:
      normalizeMetalSlabPctForUiStorage(
        pickField(customerRow, 'metal_slab_f_pct', defaults, 'metal_slab_f_pct', line, 'metal_slab_f_pct') as
          | number
          | null,
      ) ?? line.metal_slab_f_pct,
    invoice_item_name: metalLocked
      ? line.invoice_item_name
      : (defaults.invoice_item_name as string) || line.invoice_item_name,
    hsn_code: metalLocked
      ? line.hsn_code
      : (defaults.hsn_code as string) || line.hsn_code,
    displayMcRatePerUnit: null,
    displayMcInr: null,
    displayMcBeforeDiscount: null,
    displayMcDiscountPct: null,
  }
  let out = applyCustomerSlabToLine(merged, customerRow, rateSlab)
  if (giftStockSnap) {
    const keepNum = (v: unknown) =>
      v != null && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : undefined
    out = {
      ...out,
      name: giftStockSnap.name || out.name,
      wastage_pct: keepNum(giftStockSnap.wastage_pct) ?? out.wastage_pct,
      mc_rate: keepNum(giftStockSnap.mc_rate) ?? out.mc_rate,
      mc_rate_slab_r: keepNum(giftStockSnap.mc_rate_slab_r) ?? out.mc_rate_slab_r,
      mc_rate_slab_r1: keepNum(giftStockSnap.mc_rate_slab_r1) ?? out.mc_rate_slab_r1,
      mc_rate_slab_w: keepNum(giftStockSnap.mc_rate_slab_w) ?? out.mc_rate_slab_w,
      mc_rate_slab_f: keepNum(giftStockSnap.mc_rate_slab_f) ?? out.mc_rate_slab_f,
      mc_type: giftStockSnap.mc_type ?? out.mc_type,
    }
  }
  return out
}