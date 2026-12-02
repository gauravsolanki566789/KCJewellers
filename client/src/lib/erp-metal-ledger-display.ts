import type { ErpBill, ErpBillLine } from '@/components/reseller/erp/erp-ui'
import { billLinesRatesUnfixed, type ErpBillSession } from '@/lib/erp-bill-session'
import {
  computeMetalBillSummary,
  isMetalBillSession,
} from '@/lib/erp-metal-bill'
import { formatErpInr } from '@/lib/reseller-erp-modules'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'
import { pdfFooterTotalWeightGm } from '@/lib/erp-quote-pdf-weight'

function sessionOf(bill: ErpBill): ErpBillSession & Record<string, unknown> {
  return (bill.session || {}) as ErpBillSession & Record<string, unknown>
}

export function metalLedgerBillWeightGm(bill: ErpBill, lines?: ErpBillLine[]): number {
  const s = sessionOf(bill)
  const fromSession =
    Number(s.metalLedgerWeightGm) ||
    Number(s.jainavMetalOwedGm) ||
    Number(s.metalBillWeightGm) ||
    0
  if (fromSession > 0) return Math.round(fromSession * 1000) / 1000
  const list = lines ?? bill.lines ?? []
  if (!list.length) return 0
  const slab = (s.rateSlab as ErpRateSlab) || 'R'
  const ratesUnfixed = s.ratesUnfixed === true || billLinesRatesUnfixed(list)
  return pdfFooterTotalWeightGm(list, ratesUnfixed, slab)
}

export function billUsesMetalLedgerLiteDisplay(
  bill: ErpBill,
  metalLedgerShopEnabled?: boolean,
): boolean {
  const s = sessionOf(bill)
  if (s.metal_ledger_shop !== true && !metalLedgerShopEnabled) return false
  if (isMetalBillSession(s)) return true
  const lines = bill.lines ?? []
  if (s.ratesUnfixed === true || (lines.length > 0 && billLinesRatesUnfixed(lines))) return true
  return false
}

export function metalLedgerMcForwardTotalInr(
  bill: ErpBill,
  gstEnabled = true,
): number {
  const s = sessionOf(bill)
  const lines = bill.lines ?? []
  const slab = (s.rateSlab as ErpRateSlab) || 'R'
  if (lines.length) {
    const summary = computeMetalBillSummary({
      lines,
      slab,
      gstOn: gstEnabled !== false && s.gstEnabled !== false,
    })
    return summary.roundedTotal
  }
  const mc = Number(s.metalBillMcInr) || Number(s.jainavMcOwedInr) || Number(s.metalLedgerMcInr) || 0
  if (mc > 0 && gstEnabled !== false) {
    return Math.round(mc * 1.05)
  }
  return Number(bill.total_inr) || 0
}

/** Sales / estimate list cell: `49.29 grams ₹2,398` when metal ledger + metal bill or rate unfix. */
export function formatMetalLedgerBillListTotal(
  bill: ErpBill,
  opts?: { metalLedgerShop?: boolean; compactGrams?: boolean },
): string {
  if (!billUsesMetalLedgerLiteDisplay(bill, opts?.metalLedgerShop)) {
    return formatErpInr(bill.total_inr)
  }
  const wt = metalLedgerBillWeightGm(bill)
  const s = sessionOf(bill)
  const gstOn = s.gstEnabled !== false
  const amount = isMetalBillSession(s)
    ? Number(bill.total_inr) || metalLedgerMcForwardTotalInr(bill, gstOn)
    : metalLedgerMcForwardTotalInr(bill, gstOn)
  const unit = opts?.compactGrams ? 'g' : 'grams'
  const wtLabel = wt > 0 ? `${wt.toFixed(2)} ${unit}` : '—'
  return `${wtLabel}  ${formatErpInr(amount)}`
}