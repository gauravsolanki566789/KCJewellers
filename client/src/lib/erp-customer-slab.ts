import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
import { collapseSlabStyleCode } from '@/lib/customer-slabs-excel-import'
import { normalizeMcTypeInput } from '@/lib/erp-mc-type-field'

export type CustomerSlabRow = {
  id?: number
  customer_id: number
  customer_name?: string | null
  customer_mobile?: string | null
  metal_type: string
  style_code: string
  sku: string
  purity?: number | null
  mc_type?: string | null
  wastage_pct?: number | null
  wastage_pct_slab_r?: number | null
  wastage_pct_slab_r1?: number | null
  wastage_pct_slab_w?: number | null
  wastage_pct_slab_f?: number | null
  mc_rate?: number | null
  mc_rate_slab_r?: number | null
  mc_rate_slab_r1?: number | null
  mc_rate_slab_w?: number | null
  mc_rate_slab_f?: number | null
  metal_slab_r_pct?: number | null
  metal_slab_r1_pct?: number | null
  metal_slab_w_pct?: number | null
  metal_slab_f_pct?: number | null
}

function norm(v: unknown): string {
  return String(v || '').trim().toUpperCase()
}

function normStyle(v: unknown): string {
  return collapseSlabStyleCode(String(v || '')).toUpperCase()
}

/** Stock labels sometimes truncate SKU (e.g. STONE HALF S vs STONE HALF SET). */
function skuNormLoose(v: string): string {
  return norm(v).replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ')
}

function skuMatches(stockSku: string, slabSku: string): boolean {
  const a = skuNormLoose(stockSku)
  const b = skuNormLoose(slabSku)
  if (!a || !b) return false
  if (a === b) return true
  if (a.length >= 6 && b.startsWith(a)) return true
  if (b.length >= 6 && a.startsWith(b)) return true
  return false
}

function metalKey(v: unknown): string {
  const s = String(v || '').toLowerCase()
  if (s.includes('gold')) return 'GOLD'
  if (s.includes('silver')) return 'SILVER'
  return s.toUpperCase()
}

function purityNear(a: number, b: number): boolean {
  if (Math.abs(a - b) < 0.05) return true
  // Sterling fineness is often stored as 925 or 92.5 (display only — no stock rewrite).
  const scale = (p: number) => (p >= 100 && p <= 999 && Number.isInteger(p) ? p / 10 : p)
  const aa = scale(a)
  const bb = scale(b)
  if (aa !== a || bb !== b) return Math.abs(aa - bb) < 0.05
  return false
}

export function matchCustomerSlab(
  line: Pick<ErpBillLine, 'style_code' | 'sku' | 'metal_type' | 'purity'>,
  rows: CustomerSlabRow[] | null | undefined,
): CustomerSlabRow | null {
  if (!rows?.length) return null
  const style = normStyle(line.style_code)
  const sku = norm(line.sku)
  if (!style) return null
  const metal = metalKey(line.metal_type)
  const linePurity =
    line.purity != null && Number.isFinite(Number(line.purity)) && Number(line.purity) > 0
      ? Number(line.purity)
      : null
  const styleMetalOk = (r: CustomerSlabRow) =>
    normStyle(r.style_code) === style &&
    (!r.metal_type || metalKey(r.metal_type) === metal || metalKey(r.metal_type) === '')
  const skuOk = (r: CustomerSlabRow) => {
    const slabSku = norm(r.sku)
    if (!slabSku) return true
    if (!sku) return false
    return skuMatches(sku, r.sku)
  }
  let candidates = rows.filter((r) => styleMetalOk(r) && skuOk(r))
  const skuSpecific = candidates.filter((r) => norm(r.sku) && sku && skuMatches(sku, r.sku))
  if (skuSpecific.length) candidates = skuSpecific
  else candidates = candidates.filter((r) => !norm(r.sku))
  if (!candidates.length) return null

  const withPurity = candidates.filter((r) => r.purity != null && Number.isFinite(Number(r.purity)))
  const withoutPurity = candidates.filter((r) => r.purity == null)

  if (linePurity != null) {
    const exact = withPurity.find((r) => purityNear(Number(r.purity), linePurity))
    if (exact) return exact
    // Style-level slab with blank purity applies to all karats (typical silver 92.5 stock).
    if (withoutPurity.length) return withoutPurity[0]
    // Gold SKU has multiple karat rows — wait until purity matches a row.
    if (metal === 'GOLD' && withPurity.length > 1) return null
    if (withPurity.length === 1) return withPurity[0]
    return null
  }

  if (withoutPurity.length) return withoutPurity[0]
  if (withPurity.length === 1) return withPurity[0]
  // Gold SKU has multiple karat rows — wait until purity is entered on the bill line.
  if (metal === 'GOLD' && withPurity.length > 1) return null
  return withPurity[0] || candidates[0] || null
}

/** Wastage % for the active billing slab (Wast % SPOT → R1, etc.). */
export function customerWastageForSlab(
  row: CustomerSlabRow | null | undefined,
  rateSlab?: string | null,
): number | null {
  if (!row) return null
  const slab = String(rateSlab || '').trim().toUpperCase()
  const bySlab =
    slab === 'R1'
      ? row.wastage_pct_slab_r1
      : slab === 'W'
        ? row.wastage_pct_slab_w
        : slab === 'F'
          ? row.wastage_pct_slab_f
          : slab === 'R' || slab === 'Q'
            ? row.wastage_pct_slab_r
            : null
  if (bySlab != null && Number.isFinite(Number(bySlab))) return Number(bySlab)
  if (row.wastage_pct != null && Number.isFinite(Number(row.wastage_pct))) {
    return Number(row.wastage_pct)
  }
  return null
}

function pickNum(override: number | null | undefined, fallback: number | null | undefined): number | null {
  if (override != null && Number.isFinite(Number(override))) return Number(override)
  return fallback ?? null
}

function slabMcFromRow(
  row: CustomerSlabRow,
  slab: string,
): number | null {
  const pick = (v: unknown): number | null => {
    if (v == null || v === '') return null
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  if (slab === 'R1') return pick(row.mc_rate_slab_r1)
  if (slab === 'W') return pick(row.mc_rate_slab_w)
  if (slab === 'F') return pick(row.mc_rate_slab_f)
  if (slab === 'R' || slab === 'Q') return pick(row.mc_rate_slab_r)
  return null
}

/** MC for the active billing slab (MC SPOT → R1, MC ADV → W, etc.), then generic MC. */
export function customerMcForSlab(
  row: CustomerSlabRow | null | undefined,
  rateSlab?: string | null,
): number | null {
  if (!row) return null
  const slab = String(rateSlab || '').trim().toUpperCase()
  const bySlab = slabMcFromRow(row, slab)
  if (bySlab != null) return bySlab
  return pickNum(row.mc_rate, null)
}

/** Customer slab wins when set; otherwise keep design-master / stock values. */
function isStockMetalLockedLine(
  line: Pick<ErpBillLine, 'manualEntry' | 'stock_piece_id' | 'barcode' | 'metal_type'>,
): boolean {
  if (line.manualEntry) return false
  if (line.stock_piece_id != null) return true
  const m = String(line.metal_type || '').toLowerCase()
  const bucket = m.includes('gold') ? 'gold' : m.includes('silver') ? 'silver' : ''
  return Boolean(String(line.barcode || '').trim()) && Boolean(bucket)
}

export function isGiftStockSkuLine(line: ErpBillLine): boolean {
  const sku = String(line.sku || '').toUpperCase()
  const style = String(line.style_code || '').toUpperCase()
  return sku.includes('GIFT') || style.includes('GIFT')
}

export function applyCustomerSlabToLine(
  line: ErpBillLine,
  row: CustomerSlabRow | null,
  rateSlab?: string | null,
): ErpBillLine {
  if (!row) return line
  const stockLocked = isStockMetalLockedLine(line)
  const giftStock = stockLocked && isGiftStockSkuLine(line)
  const stockWast =
    line.wastage_pct != null && Number.isFinite(Number(line.wastage_pct)) ? Number(line.wastage_pct) : null
  const pickMc = (customer: number | null, fromLine: number | null | undefined) =>
    giftStock && fromLine != null && Number.isFinite(Number(fromLine)) && Number(fromLine) > 0
      ? Number(fromLine)
      : pickNum(customer, fromLine)
  return {
    ...line,
    wastage_pct:
      stockLocked && stockWast != null ? stockWast : pickNum(customerWastageForSlab(row, rateSlab), line.wastage_pct),
    mc_rate: line.mcUserLocked
      ? line.mc_rate
      : pickMc(customerMcForSlab(row, rateSlab), line.mc_rate),
    mc_rate_catalog: pickNum(row.mc_rate, line.mc_rate_catalog ?? line.mc_rate),
    mc_type: normalizeMcTypeInput(row.mc_type) ?? line.mc_type,
    mc_rate_slab_r: pickMc(pickNum(row.mc_rate_slab_r, null), line.mc_rate_slab_r),
    mc_rate_slab_r1: pickMc(pickNum(row.mc_rate_slab_r1, null), line.mc_rate_slab_r1),
    mc_rate_slab_w: pickMc(pickNum(row.mc_rate_slab_w, null), line.mc_rate_slab_w),
    mc_rate_slab_f: pickMc(pickNum(row.mc_rate_slab_f, null), line.mc_rate_slab_f),
    metal_slab_r_pct: pickNum(row.metal_slab_r_pct, line.metal_slab_r_pct),
    metal_slab_r1_pct: pickNum(row.metal_slab_r1_pct, line.metal_slab_r1_pct),
    metal_slab_w_pct: pickNum(row.metal_slab_w_pct, line.metal_slab_w_pct),
    metal_slab_f_pct: pickNum(row.metal_slab_f_pct, line.metal_slab_f_pct),
  }
}

export function overlayCustomerSlabsOnLine(
  line: ErpBillLine,
  rows: CustomerSlabRow[] | null | undefined,
): ErpBillLine {
  return applyCustomerSlabToLine(line, matchCustomerSlab(line, rows))
}
