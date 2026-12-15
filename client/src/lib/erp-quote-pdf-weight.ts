import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
import { billingWastageDisplay } from '@/lib/erp-billing-display'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'
import { erpGoldBillableWeightGm } from '@/lib/pricing'
import {
  erpLineBillPieceCount,
  isPiecePricedBillLine,
  isShippingChargeLine,
  shouldUseWeightSilverNotMrp,
} from '@/lib/erp-billing-pricing'

/** Footer TOTAL WEIGHT — net×pcs (fixed rate) or (net+wastage%)×pcs (rate unfix). */
export function pdfFooterTotalWeightGm(
  lines: ErpBillLine[],
  ratesUnfixed: boolean,
  rateSlab: ErpRateSlab,
): number {
  let sum = 0
  for (const line of lines) {
    if (isShippingChargeLine(line)) continue
    const net = Number(line.originalWeightGm ?? line.weightGm) || 0
    const qty = erpLineBillPieceCount(line) || 1
    if (net <= 0) continue
    if (shouldUseWeightSilverNotMrp(line)) {
      sum += net * qty
      continue
    }
    if (line.manualCategory === 'gift' || line.mrpMode || isPiecePricedBillLine(line)) continue
    if (ratesUnfixed) {
      const wastRaw = billingWastageDisplay(line, rateSlab)
      const wast = typeof wastRaw === 'number' ? wastRaw : Number(wastRaw) || 0
      const metal = String(line.metal_type || '').toLowerCase()
      let perPc = net
      if (metal.startsWith('gold')) {
        const purity = Number(line.purity) || 0
        perPc =
          purity > 0 || wast > 0 ? erpGoldBillableWeightGm(net, purity, wast) : net
      } else if (wast > 0) {
        perPc = net * (1 + wast / 100)
      }
      sum += perPc * qty
    } else {
      const metal = String(line.metal_type || '').toLowerCase()
      if (metal.startsWith('gold')) {
        const purity = Number(line.purity) || 0
        if (purity > 0) {
          sum += (net * purity) / 100 * qty
          continue
        }
      }
      sum += net * qty
    }
  }
  return Math.round(sum * 1000) / 1000
}

/** Show billable gm without shaving 7.875 → 7.88 (up to 3 dp, trim trailing zeros). */
export function formatPdfFooterWeightGm(gm: number): string {
  const n = Math.round(gm * 1000) / 1000
  if (!Number.isFinite(n)) return '0g'
  const s = n.toFixed(3).replace(/\.?0+$/, '')
  return `${s}g`
}
