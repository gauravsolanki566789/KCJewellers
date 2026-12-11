import type { ErpBill, ErpBillLine } from '@/components/reseller/erp/erp-ui'
import { billLinesRatesUnfixed, type ErpBillSession } from '@/lib/erp-bill-session'
import {
  computeMetalBillSummary,
  isMetalBillSession,
} from '@/lib/erp-metal-bill'
import { formatErpInr } from '@/lib/reseller-erp-modules'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'
import { pdfFooterTotalWeightGm } from '@/lib/erp-quote-pdf-weight'
import { metalBillPhysicalWeightGm } from '@/lib/erp-metal-bill'

function sessionOf(bill: ErpBill): ErpBillSession & Record<string, unknown> {
  return (bill.session || {}) as ErpBillSession & Record<string, unknown>
}

export function metalLedgerBillWeightGm(bill: ErpBill, lines?: ErpBillLine[]): number {
  const s = sessionOf(bill)
  const list = lines ?? bill.lines ?? []
  const slab = (s.rateSlab as ErpRateSlab) || 'R'
  if (isMetalBillSession(s) && list.length) {
    const phys = list.reduce((sum, line) => sum + metalBillPhysicalWeightGm(line, slab), 0)
    if (phys > 0) return Math.round(phys * 1000) / 1000
  }
  const fromSession =
    Number(s.metalLedgerWeightGm) ||
    Number(s.jainavMetalOwedGm) ||
    Number(s.metalBillWeightGm) ||
    0
  if (fromSession > 0) return Math.round(fromSession * 1000) / 1000
  if (!list.length) return 0
  const ratesUnfixed = s.ratesUnfixed === true || billLinesRatesUnfixed(list)
  return pdfFooterTotalWeightGm(list, ratesUnfixed, slab)
}

export function billDominantMetalLabel(bill: ErpBill): string | null {
  const lines = bill.lines ?? []
  let goldWt = 0
  let silverWt = 0
  for (const line of lines) {
    const m = String(line.metal_type || '').toLowerCase()
    const wt = Number(line.originalWeightGm ?? line.weightGm) || 0
    if (wt <= 0) continue
    if (m.includes('gold')) goldWt += wt
    else if (m.includes('silver')) silverWt += wt
  }
  if (goldWt > 0 && silverWt === 0) return 'Gold'
  if (silverWt > 0 && goldWt === 0) return 'Silver'
  if (goldWt > 0 && silverWt > 0) return 'Gold + Silver'
  return null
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
  const metal = billDominantMetalLabel(bill)
  const wtLabel = wt > 0 ? `${wt.toFixed(2)} ${unit}` : '—'
  const metalPrefix = metal ? `${metal} · ` : ''
  return `${metalPrefix}${wtLabel}  ${formatErpInr(amount)}`
}