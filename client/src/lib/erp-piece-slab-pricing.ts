/**
 * Per-piece ERP slab pricing — MCRateSlabR/W/F + MetalSlabR%/W%/F% from stock Excel upload.
 * Silver MC/GM: (metal_rate + mc_per_g) × slab_adjusted_weight + GST.
 * Rate and MC are shown separately; calculation uses combined per-gram for MC/GM silver.
 */
import { isMcPerPiece, type PriceBreakdown } from '@/lib/pricing'
import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
import { erpLineNetWeightGm } from '@/lib/erp-metal-slab-field'
import { erpSilverBillWastagePct } from '@/lib/pricing'
import { normalizeErpBillMetalType } from '@/lib/erp-bill-metal-type'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'

/** Parse Excel fraction: 1 = 100%, 0.94 = 94%, 94 = 94%. */
export function parseMetalSlabFraction(raw: unknown): number {
  if (raw == null || raw === '') return 1
  const n = Number(raw)
  if (!Number.isFinite(n)) return 1
  if (n > 1) return Math.min(1, Math.max(0, n / 100))
  if (n > 0 && n <= 1) return n
  return 1
}

export function lineHasPieceSlabFields(line: ErpBillLine): boolean {
  return (
    line.mc_rate_slab_r != null ||
    line.mc_rate_slab_r1 != null ||
    line.mc_rate_slab_w != null ||
    line.mc_rate_slab_f != null ||
    line.metal_slab_r_pct != null ||
    line.metal_slab_r1_pct != null ||
    line.metal_slab_w_pct != null ||
    line.metal_slab_f_pct != null
  )
}

export function pieceSlabMcRate(line: ErpBillLine, slab: ErpRateSlab): number | null {
  if (slab === 'Q') {
    if (line.mc_rate_slab_r != null && Number.isFinite(Number(line.mc_rate_slab_r))) {
      return Number(line.mc_rate_slab_r)
    }
    return line.mc_rate ?? null
  }
  if (slab === 'R') {
    if (line.mc_rate_slab_r != null && Number.isFinite(Number(line.mc_rate_slab_r))) {
      return Number(line.mc_rate_slab_r)
    }
    return null
  }
  if (slab === 'R1') {
    if (line.mc_rate_slab_r1 != null && Number.isFinite(Number(line.mc_rate_slab_r1))) {
      return Number(line.mc_rate_slab_r1)
    }
    return null
  }
  if (slab === 'W') {
    if (line.mc_rate_slab_w != null && Number.isFinite(Number(line.mc_rate_slab_w))) {
      return Number(line.mc_rate_slab_w)
    }
    return null
  }
  if (slab === 'F') {
    if (line.mc_rate_slab_f != null && Number.isFinite(Number(line.mc_rate_slab_f))) {
      return Number(line.mc_rate_slab_f)
    }
    return null
  }
  return null
}

export function pieceSlabMetalFraction(line: ErpBillLine, slab: ErpRateSlab): number {
  if (slab === 'Q') {
    return parseMetalSlabFraction(line.metal_slab_r_pct ?? 1)
  }
  if (slab === 'R1') {
    return parseMetalSlabFraction(line.metal_slab_r1_pct ?? line.metal_slab_r_pct ?? 1)
  }
  if (slab === 'W') {
    return parseMetalSlabFraction(line.metal_slab_w_pct ?? line.metal_slab_r1_pct ?? line.metal_slab_r_pct ?? 1)
  }
  if (slab === 'F') {
    return parseMetalSlabFraction(line.metal_slab_f_pct ?? line.metal_slab_w_pct ?? 1)
  }
  return parseMetalSlabFraction(line.metal_slab_r_pct ?? 1)
}

/** Billable weight for current slab (net × metal slab %). Silver bills on tag net grams only. */
export function pieceSlabBillableWeight(line: ErpBillLine, slab: ErpRateSlab): number {
  const net = erpLineNetWeightGm(line, slab)
  if (net <= 0) return 0
  if (normalizeErpBillMetalType(line).startsWith('silver')) return net
  const frac = pieceSlabMetalFraction(line, slab)
  return Math.round(net * frac * 1000) / 1000
}

export function resolveErpSilverMetalRatePerG(
  slab: ErpRateSlab,
  silverPerG: number,
  wholesaleSilver?: number | null,
  silverRateOffsetPerG = 0,
): number {
  const offset = Math.max(0, Number(silverRateOffsetPerG) || 0)
  if (slab === 'R') return Math.max(0, silverPerG - offset)
  const wh = wholesaleSilver ?? silverPerG
  return Math.max(0, wh)
}

/** Slab/wholesale rate unless the cashier locked a custom ₹/g on the row. */
export function resolveErpLineSilverMetalRatePerG(
  line: ErpBillLine,
  slab: ErpRateSlab,
  silverPerG: number,
  wholesaleSilver?: number | null,
  silverRateOffsetPerG = 0,
): number {
  const rowRate = Number(line.ratePerGram)
  if (line.rateLocked && Number.isFinite(rowRate) && rowRate > 0) return rowRate
  const slabRate = resolveErpSilverMetalRatePerG(
    slab,
    silverPerG,
    wholesaleSilver,
    silverRateOffsetPerG,
  )
  if (slab === 'R' && Number.isFinite(rowRate) && rowRate > 0) return rowRate
  return slabRate
}

/** Apply slab-adjusted weight + per-slab MC to a bill line (before totals). */
export function applyPieceSlabToLine(line: ErpBillLine, slab: ErpRateSlab): ErpBillLine {
  if (!lineHasPieceSlabFields(line)) return line
  const net = erpLineNetWeightGm(line, slab) || null
  const isSilver = normalizeErpBillMetalType(line).startsWith('silver')
  const billWt = isSilver ? net : pieceSlabBillableWeight(line, slab)
  return {
    ...line,
    originalWeightGm: net,
    weightGm: billWt,
  }
}

/** Weight + displayed MC when billing slab changes (R / W / F / Q). */
export function applyBillingSlabToLine(line: ErpBillLine, slab: ErpRateSlab): ErpBillLine {
  let next = line
  if (lineHasPieceSlabFields(line)) {
    next = applyPieceSlabToLine(line, slab)
  }
  const clearMcDisplay = {
    displayMcRatePerUnit: null,
    displayMcInr: null,
    displayMcBeforeDiscount: null,
    displayMcDiscountPct: null,
  }
  if (line.mcUserLocked) {
    return lineHasPieceSlabFields(line) ? { ...next, ...clearMcDisplay } : line
  }
  const slabMc = pieceSlabMcRate(line, slab)
  if (slabMc != null && Number.isFinite(slabMc)) {
    return { ...next, ...clearMcDisplay, mc_rate: slabMc }
  }
  if (line.manualEntry) {
    return lineHasPieceSlabFields(line) ? { ...next, ...clearMcDisplay } : line
  }
  if (!lineHasPieceSlabFields(line)) return line
  const base = Number(line.mc_rate_catalog ?? 0)
  if (base > 0) {
    return { ...next, ...clearMcDisplay, mc_rate: base }
  }
  return { ...next, ...clearMcDisplay }
}

export function computeErpPieceSlabBreakdown(
  line: ErpBillLine,
  slab: ErpRateSlab,
  silverPerG: number,
  wholesaleSilver?: number | null,
  gstPct = 3,
  silverRateOffsetPerG = 0,
  mcDiscountPct = 0,
  effectiveMcPerUnit?: number | null,
): PriceBreakdown {
  const netWt = erpLineNetWeightGm(line, slab)
  const isSilver = normalizeErpBillMetalType(line).startsWith('silver')
  const billWt = isSilver ? netWt : pieceSlabBillableWeight(line, slab)
  const metalRate = resolveErpLineSilverMetalRatePerG(
    line,
    slab,
    silverPerG,
    wholesaleSilver,
    silverRateOffsetPerG,
  )
  const mcRate =
    effectiveMcPerUnit != null && Number(effectiveMcPerUnit) > 0
      ? Number(effectiveMcPerUnit)
      : Number(pieceSlabMcRate(line, slab) ?? 0) || 0
  const qty = Math.max(1, Number(line.qty) || 1)
  const stone = Number(line.stone_charges || 0) || 0
  const box = Number(line.box_charges || 0) || 0
  const mcGm = !isMcPerPiece(line.mc_type)

  let metalPart: number
  let mc: number

  const wastPct = erpSilverBillWastagePct(line)
  const mcWt =
    mcGm && wastPct > 0 ? Math.round(netWt * (1 + wastPct / 100) * 1000) / 1000 : netWt

  const mcDisc = Math.max(0, Math.min(100, Number(mcDiscountPct) || 0))
  const skipTierDisc = effectiveMcPerUnit != null && Number(effectiveMcPerUnit) > 0
  if (mcGm) {
    metalPart = Math.round(metalRate * billWt * qty)
    mc = Math.round(mcRate * mcWt * qty * 100) / 100
    if (!skipTierDisc && mcDisc > 0) mc = Math.round(mc * (1 - mcDisc / 100) * 100) / 100
  } else {
    metalPart = Math.round(metalRate * billWt * qty)
    const mcRaw = Math.round(mcRate * qty * 100) / 100
    mc = !skipTierDisc && mcDisc > 0 ? Math.round(mcRaw * (1 - mcDisc / 100) * 100) / 100 : mcRaw
  }

  const taxable = metalPart + mc + stone + box
  const total = Math.round(taxable * (1 + gstPct / 100))
  const gstAmt = total - taxable

  return {
    metal: metalPart,
    mc,
    stone,
    cgst: gstAmt / 2,
    sgst: gstAmt / 2,
    taxable,
    total,
    rate_per_gram: metalRate,
    net_weight: netWt,
    billable_weight_gm: billWt,
  }
}
