import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
import {
  isPiecePricedBillLine,
  isRetailQuoteSlab,
  type ErpRateSlab,
} from '@/lib/erp-billing-pricing'
import { lineHasPieceSlabFields, pieceSlabMcRate } from '@/lib/erp-piece-slab-pricing'
import { erpMcBillingWeightGm } from '@/lib/erp-manual-as-line-pricing'
import { isMcPerGmBillingType } from '@/lib/erp-mc-type-field'
import { isMcPerPiece, type PriceBreakdown } from '@/lib/pricing'

function exactMcRateDisplay(n: number): number {
  if (!Number.isFinite(n)) return n
  if (Number.isInteger(n)) return n
  const t = Math.round(n * 10000) / 10000
  return Number.isInteger(t) ? t : parseFloat(t.toFixed(4))
}

export function isGoldSlabRLine(line: ErpBillLine, slab: ErpRateSlab): boolean {
  return slab === 'R' && String(line.metal_type || '').toLowerCase().startsWith('gold')
}

/** Slab R gold with MC-style pricing (wastage bundled into MC). When false, use wastage % display. */
export function isGoldSlabRMcPricing(
  line: ErpBillLine,
  slab: ErpRateSlab,
  goldSlabRShowMc = true,
): boolean {
  return isGoldSlabRLine(line, slab) && goldSlabRShowMc !== false
}

/** Grid / PDF display for wastage % — gold shows catalogue / edited wastage. */
export function billingWastageDisplay(
  line: ErpBillLine,
  slab: ErpRateSlab,
  goldSlabRShowMc = true,
): string | number {
  if (isGoldSlabRLine(line, slab)) {
    if (line.displayWastagePct != null) return line.displayWastagePct
    return line.wastage_pct ?? ''
  }
  if (isGoldSlabRMcPricing(line, slab, goldSlabRShowMc)) return 0
  if (line.displayWastagePct != null) return line.displayWastagePct
  return line.wastage_pct ?? ''
}

export function applyErpLineMcDisplayFromBreakdown(
  line: ErpBillLine,
  bd: PriceBreakdown,
  slab: ErpRateSlab,
): Pick<
  ErpBillLine,
  'displayMcInr' | 'displayMcRatePerUnit' | 'displayMcBeforeDiscount' | 'displayMcDiscountPct'
> {
  if (!(bd.mc > 0)) {
    return {
      displayMcInr: null,
      displayMcRatePerUnit: null,
      displayMcBeforeDiscount: null,
      displayMcDiscountPct: null,
    }
  }
  const qty = Math.max(1, Number(line.qty) || 1)
  const slabMc = pieceSlabMcRate(line, slab)
  const catalogMc = Number(line.mc_rate)
  let rate: number | null = null
  if (slabMc != null && Number.isFinite(Number(slabMc)) && Number(slabMc) > 0) {
    rate = Number(slabMc)
  } else if (Number.isFinite(catalogMc) && catalogMc > 0) {
    rate = catalogMc
  } else if (isMcPerGmBillingType(line.mc_type)) {
    const wt = erpMcBillingWeightGm(line, slab)
    if (wt > 0) rate = bd.mc / wt
  } else if (isMcPerPiece(line.mc_type) || catalogMc > 0) {
    rate = bd.mc / qty
  }
  return {
    displayMcInr: Math.round(bd.mc * 100) / 100,
    displayMcRatePerUnit: rate != null ? exactMcRateDisplay(rate) : undefined,
    displayMcBeforeDiscount:
      bd.mc_before_discount != null && bd.mc_before_discount > bd.mc
        ? Math.round(bd.mc_before_discount * 100) / 100
        : undefined,
    displayMcDiscountPct: bd.mc_discount_pct ?? undefined,
  }
}

/** Grid / PDF display for MC — per-unit rate only (never line MC ₹ total in the MC column). */
export function billingMcDisplay(
  line: ErpBillLine,
  slab: ErpRateSlab,
  goldSlabRShowMc = true,
): string | number {
  if (line.mcUserLocked && line.mc_rate != null && Number.isFinite(Number(line.mc_rate))) {
    return exactMcRateDisplay(Number(line.mc_rate))
  }
  if (
    line.displayMcRatePerUnit != null &&
    Number(line.displayMcRatePerUnit) > 0 &&
    !isGoldSlabRMcPricing(line, slab, goldSlabRShowMc)
  ) {
    return exactMcRateDisplay(Number(line.displayMcRatePerUnit))
  }
  if (slab !== 'R' && slab !== 'Q' && lineHasPieceSlabFields(line)) {
    const slabMc = pieceSlabMcRate(line, slab)
    if (slabMc != null && Number.isFinite(Number(slabMc)) && Number(slabMc) > 0) {
      return exactMcRateDisplay(Number(slabMc))
    }
    if (!line.manualEntry) return ''
  }
  if (
    line.displayMcRatePerUnit != null &&
    Number(line.displayMcRatePerUnit) > 0 &&
    slab !== 'R' &&
    slab !== 'Q' &&
    !lineHasPieceSlabFields(line) &&
    !isGoldSlabRMcPricing(line, slab, goldSlabRShowMc)
  ) {
    const n = Number(line.displayMcRatePerUnit)
    return exactMcRateDisplay(n)
  }
  return line.mc_rate ?? ''
}

/** Short hint for MC discount (Slab R gold with catalog MC disc %). */
export function billingMcDiscountHint(
  line: ErpBillLine,
  slab: ErpRateSlab,
  goldSlabRShowMc = true,
): string | null {
  if (!isGoldSlabRMcPricing(line, slab, goldSlabRShowMc)) return null
  if (
    line.displayMcBeforeDiscount != null &&
    line.displayMcDiscountPct != null &&
    line.displayMcInr != null &&
    line.displayMcBeforeDiscount > line.displayMcInr
  ) {
    return `${Math.round(line.displayMcDiscountPct)}% off · was ₹${Math.round(line.displayMcBeforeDiscount).toLocaleString('en-IN')}`
  }
  return null
}

/** PDF-friendly MC cell — shows discounted MC with before/after when applicable. */
export function billingMcPdfText(
  line: ErpBillLine,
  slab: ErpRateSlab,
  goldSlabRShowMc = true,
): string {
  const mc = billingMcDisplay(line, slab, goldSlabRShowMc)
  if (mc === '' || mc == null) return '—'
  const hint = billingMcDiscountHint(line, slab, goldSlabRShowMc)
  if (hint) return `${mc} (${hint})`
  return String(mc)
}

/** Line-sum net (incl. GST) before settlement discount typed in Discount (₹). */
export function erpLinesNetBeforeSettlementDiscount(linesNetTotal: number): number {
  return Math.round(linesNetTotal)
}

/** Final bill/estimate total after explicit settlement discount (46 → net−46; −54 → net+54). */
export function erpSettledTotalInr(
  linesNetTotal: number,
  explicitCashDiscountInr: number | null | undefined,
): number {
  const net = erpLinesNetBeforeSettlementDiscount(linesNetTotal)
  if (explicitCashDiscountInr == null || !Number.isFinite(Number(explicitCashDiscountInr))) {
    return net
  }
  return Math.max(0, net - Math.round(Number(explicitCashDiscountInr)))
}

/** Saved total_inr for estimates & sales (unchanged when Discount field empty). */
export function resolveErpBillTotalInr(params: {
  linesNetTotal: number
  billType: 'sale' | 'estimate'
  explicitCashDiscountInr: number | null
  collectedAmountInr: number | null
  /** Jainav/lane sales: use collected when no explicit settlement discount. */
  shadowSaleUsesCollected: boolean
}): number {
  if (
    params.explicitCashDiscountInr != null &&
    Number.isFinite(params.explicitCashDiscountInr)
  ) {
    return erpSettledTotalInr(params.linesNetTotal, params.explicitCashDiscountInr)
  }
  if (
    params.billType === 'sale' &&
    params.shadowSaleUsesCollected &&
    params.collectedAmountInr != null &&
    params.collectedAmountInr > 0
  ) {
    const netRounded = erpSettledTotalInr(params.linesNetTotal, null)
    if (params.collectedAmountInr < netRounded - 0.5) {
      return netRounded
    }
    return Math.round(params.collectedAmountInr)
  }
  return erpLinesNetBeforeSettlementDiscount(params.linesNetTotal)
}

/** Sum of catalog MC discounts across lines (before − after). */
export function computeMcDiscountTotal(lines: ErpBillLine[]): number {
  return lines.reduce((sum, line) => {
    if (
      line.displayMcBeforeDiscount != null &&
      line.displayMcInr != null &&
      line.displayMcBeforeDiscount > line.displayMcInr
    ) {
      return sum + Math.round(line.displayMcBeforeDiscount - line.displayMcInr)
    }
    return sum
  }, 0)
}

export type BillingDiscountSummary = {
  mcDiscountInr: number
  /** Slab R live silver vs line ₹/g × pure weight × pcs (matches Epson “Disc on Silver Rate”). */
  rateDiscountInr: number
  /** User-entered settlement discount (₹) — not auto-derived from collected. */
  cashDiscountInr: number
  /** Net − collected (informational until user confirms Discount field). */
  balanceInr: number | null
  totalDiscountInr: number
  collectedAmount: number | null
}

/** Epson-aligned silver rate savings for estimate PDF / billing footer. */
export function computeSilverRateDiscountTotal(
  lines: ErpBillLine[],
  rateSlab: ErpRateSlab,
  silverPerG: number,
  displayRates?: unknown,
): number {
  if (isRetailQuoteSlab(rateSlab)) return 0
  const rates = displayRates as { silver?: number } | null | undefined
  const liveSilver =
    silverPerG > 0 ? silverPerG : Number(rates?.silver) > 0 ? Number(rates?.silver) : 0
  if (liveSilver <= 0) return 0

  let sum = 0
  for (const line of lines) {
    if (line.manualCategory === 'gift' || line.mrpMode || isPiecePricedBillLine(line)) continue
    const metal = String(line.metal_type || '').toLowerCase()
    if (!metal.startsWith('silver')) continue

    const net = Number(line.originalWeightGm ?? line.weightGm) || 0
    if (net <= 0) continue
    const qty = Math.max(1, Number(line.qty) || 1)
    const wastRaw = billingWastageDisplay(line, rateSlab)
    const wast = typeof wastRaw === 'number' ? wastRaw : Number(wastRaw) || 0
    const perPc = wast > 0 ? net * (1 + wast / 100) : net
    const totalPureWt = Math.round(perPc * qty * 1000) / 1000

    const lineRate = line.ratePerGram != null ? Number(line.ratePerGram) : NaN
    if (!Number.isFinite(lineRate) || lineRate <= 0 || liveSilver <= lineRate) continue
    sum += Math.round((liveSilver - lineRate) * totalPureWt)
  }
  return sum
}

/** MC slab savings + optional explicit cash discount (balance is display-only). */
export function computeBillingDiscountSummary(params: {
  netTotal: number
  collectedAmount: number | null
  explicitCashDiscountInr: number | null
  lines: ErpBillLine[]
  rateSlab?: ErpRateSlab
  silverPerG?: number
  displayRates?: unknown
}): BillingDiscountSummary {
  const mcDiscountInr = computeMcDiscountTotal(params.lines)
  const rateDiscountInr =
    params.rateSlab != null
      ? computeSilverRateDiscountTotal(
          params.lines,
          params.rateSlab,
          Number(params.silverPerG) || 0,
          params.displayRates,
        )
      : 0
  const collectedAmount = params.collectedAmount
  const settledTotal = erpSettledTotalInr(params.netTotal, params.explicitCashDiscountInr)
  const balanceInr =
    collectedAmount != null && params.netTotal > 0
      ? Math.round(settledTotal - collectedAmount)
      : null
  const cashDiscountInr =
    params.explicitCashDiscountInr != null && Number.isFinite(params.explicitCashDiscountInr)
      ? Math.round(params.explicitCashDiscountInr)
      : 0
  const totalDiscountInr =
    mcDiscountInr +
    rateDiscountInr +
    (params.explicitCashDiscountInr != null ? cashDiscountInr : 0)
  return {
    mcDiscountInr,
    rateDiscountInr,
    cashDiscountInr,
    balanceInr,
    totalDiscountInr,
    collectedAmount,
  }
}
