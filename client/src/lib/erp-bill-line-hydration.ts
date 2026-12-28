import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
import { isShippingChargeLine } from '@/lib/erp-billing-pricing'
import { isShippingStockLabel, normalizeShippingLineDisplayFields } from '@/lib/erp-billing-shortcuts'
import { normalizeMetalSlabPctForUiStorage } from '@/lib/erp-metal-slab-field'
import { inferMcRateCatalogPatch } from '@/lib/erp-mc-slab-effective'

const NUMERIC_LINE_KEYS: (keyof ErpBillLine)[] = [
  'weightGm',
  'originalWeightGm',
  'gross_weight',
  'bag_wt',
  'purity',
  'wastage_pct',
  'ratePerGram',
  'mc_rate',
  'mc_rate_catalog',
  'mc_rate_slab_r',
  'mc_rate_slab_w',
  'mc_rate_slab_f',
  'metal_slab_r_pct',
  'metal_slab_r1_pct',
  'metal_slab_w_pct',
  'metal_slab_f_pct',
  'qty',
  'tag_pcs',
  'box_charges',
  'stone_charges',
  'fixed_price',
  'fixed_price_r',
  'unitInr',
  'mrpListPrice',
  'lineTotalInr',
  'displayMcInr',
  'displayMcBeforeDiscount',
  'displayMcDiscountPct',
  'displayWastagePct',
  'displayMcRatePerUnit',
]

function coerceNum(v: unknown): number | null {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim())
  return Number.isFinite(n) ? n : null
}

/** Parse saved bill JSON lines before recalc (avoids string math & double-discount drift). */
export function normalizeErpBillLineFromStorage(line: ErpBillLine): ErpBillLine {
  const next: ErpBillLine = { ...line }
  for (const key of NUMERIC_LINE_KEYS) {
    const coerced = coerceNum(line[key])
    if (coerced != null) {
      ;(next as Record<string, unknown>)[key] = coerced
    }
  }
  if (line.rateLocked != null) {
    next.rateLocked = !!line.rateLocked
  }
  if (line.manualEntry != null) next.manualEntry = !!line.manualEntry
  if (line.mrpMode != null) next.mrpMode = !!line.mrpMode
  for (const key of ['metal_slab_r_pct', 'metal_slab_r1_pct', 'metal_slab_w_pct', 'metal_slab_f_pct'] as const) {
    const ui = normalizeMetalSlabPctForUiStorage(line[key])
    if (ui != null) next[key] = ui
  }
  const catalogPatch = inferMcRateCatalogPatch(next)
  if (catalogPatch) Object.assign(next, catalogPatch)
  if (
    isShippingChargeLine(next) ||
    isShippingStockLabel(next.name, next.sku)
  ) {
    next.manualCategory = 'shipping'
    next.qty = 0
    return normalizeShippingLineDisplayFields(next)
  }
  if (next.manualCategory === 'shipping') {
    return normalizeShippingLineDisplayFields(next)
  }
  return next
}

export function normalizeErpBillLinesFromStorage(lines: ErpBillLine[]): ErpBillLine[] {
  return (lines || []).map(normalizeErpBillLineFromStorage)
}
