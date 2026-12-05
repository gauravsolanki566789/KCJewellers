import type { ErpBill, ErpBillLine } from '@/components/reseller/erp/erp-ui'

export type BillMetalTotals = {
  goldWeightGm: number
  silverWeightGm: number
  goldValueInr: number
  silverValueInr: number
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function isGoldLine(line: ErpBillLine): boolean {
  return String(line.metal_type || '').toLowerCase().includes('gold')
}

function lineValueInr(line: ErpBillLine): number {
  const direct = Number(line.lineTotalInr)
  if (Number.isFinite(direct) && direct > 0) return direct
  const unit = Number(line.unitInr) || 0
  const qty = Number(line.qty) || 1
  return unit * qty
}

/** Physical net weight per line (matches bill preview / invoice, not metal-% pure weight). */
export function linePhysicalNetWeightGm(line: ErpBillLine): number {
  const qty = Number(line.qty) || 1
  const ext = line as ErpBillLine & {
    original_weight_gm?: number | null
    net_weight?: number | null
    net_weight_gm?: number | null
    weight_gm?: number | null
  }
  const perPc =
    Number(
      ext.originalWeightGm ?? ext.original_weight_gm ?? ext.net_weight ?? ext.net_weight_gm,
    ) ||
    Number(ext.weightGm ?? ext.weight_gm) ||
    0
  return perPc > 0 ? perPc * qty : 0
}

function isGstSaleBill(bill: ErpBill): boolean {
  if (bill.gst_enabled === false) return false
  const session = bill.session
  if (session && session.gstEnabled === false) return false
  return true
}

/** Sum gold/silver weight and line value for official GST bills in the current list. */
export function summarizeBillsMetalTotals(
  bills: ErpBill[],
  opts?: { gstSalesOnly?: boolean },
): BillMetalTotals {
  let goldWeightGm = 0
  let silverWeightGm = 0
  let goldValueInr = 0
  let silverValueInr = 0

  for (const bill of bills) {
    if (String(bill.status || '').toLowerCase() === 'cancelled') continue
    if (opts?.gstSalesOnly && !isGstSaleBill(bill)) continue
    for (const line of bill.lines || []) {
      const wt = linePhysicalNetWeightGm(line)
      const val = lineValueInr(line)
      if (isGoldLine(line)) {
        goldWeightGm += wt
        goldValueInr += val
      } else {
        silverWeightGm += wt
        silverValueInr += val
      }
    }
  }

  return {
    goldWeightGm: round3(goldWeightGm),
    silverWeightGm: round3(silverWeightGm),
    goldValueInr: round2(goldValueInr),
    silverValueInr: round2(silverValueInr),
  }
}

export function billWeightGm(bill: ErpBill): number {
  let g = 0
  for (const line of bill.lines || []) {
    g += linePhysicalNetWeightGm(line)
  }
  return round3(g)
}
