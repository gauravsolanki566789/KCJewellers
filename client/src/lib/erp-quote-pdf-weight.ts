import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
import { billingWastageDisplay } from '@/lib/erp-billing-display'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'
import {
  erpLineBillPieceCount,
  isPiecePricedBillLine,
  isShippingChargeLine,
  shouldUseWeightSilverNotMrp,
} from '@/lib/erp-billing-pricing'

/** Gold footer/PDF wt: fine (net×purity%) + wastage%; 4 dp for display totals. */
export function erpGoldFooterDisplayWeightGm(
  netWt: number,
  purityPct: number,
  wastagePct: number,
): number {
  const net = Number(netWt) || 0
  if (net <= 0) return 0
  const p = Math.max(0, Number(purityPct) || 0) / 100
  const w = Math.max(0, Number(wastagePct) || 0) / 100
  const fine = net * p
  if (fine <= 0 && w <= 0) return net
  const billable = fine > 0 ? fine * (1 + w) : net
  return Math.round(billable * 10000) / 10000
}

/** Per-line total weight for billing footer & estimate PDF (gold uses purity + wastage). */
export function erpLineFooterWeightGm(
  line: ErpBillLine,
  ratesUnfixed: boolean,
  rateSlab: ErpRateSlab,
): number {
  if (isShippingChargeLine(line)) return 0
  const net = Number(line.originalWeightGm ?? line.weightGm) || 0
  const qty = erpLineBillPieceCount(line) || 1
  if (net <= 0) return 0
  if (shouldUseWeightSilverNotMrp(line)) return net * qty
  if (line.manualCategory === 'gift' || line.mrpMode || isPiecePricedBillLine(line)) return 0

  const metal = String(line.metal_type || '').toLowerCase()
  const wastRaw = billingWastageDisplay(line, rateSlab)
  const wast = typeof wastRaw === 'number' ? wastRaw : Number(wastRaw) || 0

  if (metal.startsWith('gold')) {
    const purity = Number(line.purity) || 0
    if (purity > 0 || wast > 0) {
      return erpGoldFooterDisplayWeightGm(net, purity, wast) * qty
    }
    return net * qty
  }

  if (ratesUnfixed && wast > 0) return net * (1 + wast / 100) * qty
  return net * qty
}

export function pdfFooterWeightByMetal(
  lines: ErpBillLine[],
  ratesUnfixed: boolean,
  rateSlab: ErpRateSlab,
): { goldGm: number; silverGm: number } {
  let goldGm = 0
  let silverGm = 0
  for (const line of lines) {
    const w = erpLineFooterWeightGm(line, ratesUnfixed, rateSlab)
    if (w <= 0) continue
    const metal = String(line.metal_type || '').toLowerCase()
    if (metal.startsWith('gold')) goldGm += w
    else silverGm += w
  }
  return {
    goldGm: Math.round(goldGm * 10000) / 10000,
    silverGm: Math.round(silverGm * 10000) / 10000,
  }
}

/** Footer TOTAL WEIGHT — net×pcs (fixed rate) or (net+wastage%)×pcs (rate unfix). */
export function pdfFooterTotalWeightGm(
  lines: ErpBillLine[],
  ratesUnfixed: boolean,
  rateSlab: ErpRateSlab,
): number {
  let sum = 0
  for (const line of lines) {
    sum += erpLineFooterWeightGm(line, ratesUnfixed, rateSlab)
  }
  return Math.round(sum * 10000) / 10000
}

/** Show billable gm without shaving 7.875 → 7.88 (up to 3 dp, trim trailing zeros). */
export function formatPdfFooterWeightGm(gm: number): string {
  const n = Math.round(gm * 10000) / 10000
  if (!Number.isFinite(n)) return '0g'
  const s = n.toFixed(4).replace(/\.?0+$/, '')
  return `${s}g`
}
