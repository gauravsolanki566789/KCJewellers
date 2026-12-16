import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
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

/** Stock labels sometimes truncate SKU (e.g. STONE HALF S vs STONE HALF SET). */
function skuMatches(stockSku: string, slabSku: string): boolean {
  const a = norm(stockSku)
  const b = norm(slabSku)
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

export function matchCustomerSlab(
  line: Pick<ErpBillLine, 'style_code' | 'sku' | 'metal_type' | 'purity'>,
  rows: CustomerSlabRow[] | null | undefined,
): CustomerSlabRow | null {
  if (!rows?.length) return null
  const style = norm(line.style_code)
  const sku = norm(line.sku)
  if (!style || !sku) return null
  const metal = metalKey(line.metal_type)
  const linePurity = line.purity != null && Number.isFinite(Number(line.purity)) ? Number(line.purity) : null
  const candidates = rows.filter(
    (r) =>
      norm(r.style_code) === style &&
      skuMatches(sku, r.sku) &&
      (!r.metal_type || metalKey(r.metal_type) === metal || metalKey(r.metal_type) === ''),
  )
  if (!candidates.length) return null
  if (linePurity != null) {
    const exact = candidates.find(
      (r) => r.purity != null && Math.abs(Number(r.purity) - linePurity) < 0.0001,
    )
    if (exact) return exact
  }
  return candidates.find((r) => r.purity == null) || candidates[0] || null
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
export function applyCustomerSlabToLine(
  line: ErpBillLine,
  row: CustomerSlabRow | null,
  rateSlab?: string | null,
): ErpBillLine {
  if (!row) return line
  const slab = String(rateSlab || '').toUpperCase()
  const wastageBySlab =
    slab === 'R1'
      ? row.wastage_pct_slab_r1
      : slab === 'W'
        ? row.wastage_pct_slab_w
        : slab === 'F'
          ? row.wastage_pct_slab_f
          : slab === 'R'
            ? row.wastage_pct_slab_r
            : null
  return {
    ...line,
    wastage_pct: pickNum(wastageBySlab ?? row.wastage_pct, line.wastage_pct),
    mc_rate: line.mcUserLocked
      ? line.mc_rate
      : pickNum(customerMcForSlab(row, rateSlab), line.mc_rate),
    mc_rate_catalog: pickNum(row.mc_rate, line.mc_rate_catalog ?? line.mc_rate),
    mc_type: normalizeMcTypeInput(row.mc_type) ?? line.mc_type,
    mc_rate_slab_r: pickNum(row.mc_rate_slab_r, line.mc_rate_slab_r),
    mc_rate_slab_r1: pickNum(row.mc_rate_slab_r1, line.mc_rate_slab_r1),
    mc_rate_slab_w: pickNum(row.mc_rate_slab_w, line.mc_rate_slab_w),
    mc_rate_slab_f: pickNum(row.mc_rate_slab_f, line.mc_rate_slab_f),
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
