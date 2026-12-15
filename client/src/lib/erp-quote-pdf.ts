import axios from '@/lib/axios'
import type { ErpBill, ErpBillLine } from '@/components/reseller/erp/erp-ui'
import type { ItemWithPdfImage } from '@/lib/pdf-embed-images'
import { formatErpInr } from '@/lib/reseller-erp-modules'
import { customerWhatsAppHref } from '@/lib/catalog-inquiry-shared'
import {
  billLinesRatesUnfixed,
  erpBillGstEnabled,
  isLineRateUnfixed,
  type ErpBillSession,
} from '@/lib/erp-bill-session'
import { erpLineBillPieceCount } from '@/lib/erp-billing-pricing'
import { pdfFooterTotalWeightGm, pdfFooterWeightByMetal } from '@/lib/erp-quote-pdf-weight'
import { computeMetalBillSummary } from '@/lib/erp-metal-bill'
import {
  computeLineBreakdown,
  parseSlabSettingsFromUser,
  perGramToDisplayRates,
  resolveLineDisplayRates,
} from '@/lib/erp-billing-pricing'
import {
  applyErpLineMcDisplayFromBreakdown,
  isGoldSlabRLine,
  isGoldSlabRMcPricing,
  computeBillingDiscountSummary,
  erpSettledTotalInr,
} from '@/lib/erp-billing-display'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'

export function shouldShowPaymentModeOnEstimatePdf(method?: string | null): boolean {
  const m = String(method || '').trim().toLowerCase()
  if (!m) return false
  return m !== 'cash' && m !== 'bank'
}

export type ErpQuoteTotals = {
  count: number
  weight: number
  goldWeightGm?: number
  silverWeightGm?: number
  subtotal: number
  gst: number
  net: number
  mcTotal?: number
  advancePaid?: number
  balanceDue?: number
  collectedAmount?: number
  billingDiscount?: number
  mcDiscount?: number
  cashDiscount?: number
  paymentMethod?: string
  mixedCash?: number
  mixedOnline?: number
  mixedCard?: number
}

/** Ensure Slab R gold lines carry MC discount display fields for PDF/grid. */
export function enrichErpBillLinesForDisplay(
  bill: ErpBill,
  slabSettingsRaw?: unknown,
  goldSlabRShowMc = true,
): ErpBillLine[] {
  const session = (bill.session || {}) as ErpBillSession
  const slab = (session.rateSlab || 'R') as ErpRateSlab
  const mcMode =
    session.goldSlabRShowMc != null ? session.goldSlabRShowMc !== false : goldSlabRShowMc !== false
  const slabSettings = parseSlabSettingsFromUser(slabSettingsRaw)
  const goldPerG = Number(session.goldPerG) || 0
  const silverPerG = Number(session.silverPerG) || 0
  const baseRates =
    session.displayRates ??
    (goldPerG > 0 ? perGramToDisplayRates(goldPerG, silverPerG) : [])
  const gstOn = erpBillGstEnabled(bill)

  return (bill.lines ?? []).map((line) => {
    const rates = resolveLineDisplayRates(line, baseRates, goldPerG, silverPerG)
    const bd = computeLineBreakdown(
      line,
      rates,
      slab,
      slabSettings,
      session.wholesaleGold,
      session.wholesaleSilver,
      goldPerG,
      silverPerG,
      mcMode,
      { gstEnabled: gstOn },
    )
    const next: ErpBillLine = { ...line, lineTotalInr: line.lineTotalInr ?? bd.total }
    if (isGoldSlabRLine(line, slab) && mcMode !== false) {
      next.displayWastagePct = 0
      next.displayMcInr = bd.mc > 0 ? bd.mc : null
      next.displayMcBeforeDiscount =
        bd.mc_before_discount != null && bd.mc_before_discount > bd.mc
          ? bd.mc_before_discount
          : null
      next.displayMcDiscountPct = bd.mc_discount_pct ?? null
    } else if (isGoldSlabRLine(line, slab)) {
      next.displayWastagePct = line.wastage_pct ?? bd.wastage_pct ?? null
      next.displayMcInr = null
      next.displayMcBeforeDiscount = null
      next.displayMcDiscountPct = null
    }
    if (!isGoldSlabRMcPricing(line, slab, mcMode !== false) && bd.mc > 0) {
      Object.assign(next, applyErpLineMcDisplayFromBreakdown(line, bd, slab))
    }
    return next
  })
}

function slugPart(s: string, max = 32): string {
  return s
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, max)
    .replace(/-+$/, '')
}

export function buildErpQuotePdfFilename(params: {
  billNumber: string
  customerName?: string | null
  createdAt?: string | null
}): string {
  const num = slugPart(params.billNumber.replace(/\s+/g, '-'), 32) || 'ESTIMATE'
  return `${num}.pdf`
}

export function computeErpQuoteTotals(bill: ErpBill, slabSettingsRaw?: unknown): ErpQuoteTotals {
  const enriched = enrichErpBillLinesForDisplay(bill, slabSettingsRaw)
  const lines = enriched
  const session = (bill.session || {}) as ErpBillSession
  const slabSettings = parseSlabSettingsFromUser(slabSettingsRaw)
  const goldPerG = Number(session.goldPerG) || 0
  const silverPerG = Number(session.silverPerG) || 0
  const baseRates =
    session.displayRates ??
    (goldPerG > 0 ? perGramToDisplayRates(goldPerG, silverPerG) : null)

  let subtotal = 0
  let gst = 0
  let net = 0
  let weight = 0
  let count = 0
  let mcTotal = 0

  const slab = (session.rateSlab || 'R') as ErpRateSlab
  const gstOn = erpBillGstEnabled(bill)
  const ratesUnfixed =
    session.ratesUnfixed === true || billLinesRatesUnfixed(lines)

  if (ratesUnfixed && lines.length > 0) {
    for (const line of lines) count += erpLineBillPieceCount(line)
    const summary = computeMetalBillSummary({ lines, slab, gstOn })
    weight = summary.weightGm
    subtotal = summary.mcInr
    gst = summary.gstInr
    net = summary.roundedTotal
    mcTotal = gstOn ? summary.rawTotal : summary.mcInr
  } else if (baseRates && slab) {
    for (const line of lines) {
      count += erpLineBillPieceCount(line)
      const rates = resolveLineDisplayRates(line, baseRates, goldPerG, silverPerG)
      const bd = computeLineBreakdown(
        line,
        rates,
        slab,
        slabSettings,
        session.wholesaleGold,
        session.wholesaleSilver,
        goldPerG,
        silverPerG,
        true,
        { gstEnabled: gstOn },
      )
      subtotal += bd.taxable
      gst += (bd.cgst || 0) + (bd.sgst || 0)
      net += bd.total
      mcTotal += Math.round(bd.mc || 0)
    }
    weight = pdfFooterTotalWeightGm(lines, ratesUnfixed, slab)
  } else {
    for (const line of lines) {
      count += erpLineBillPieceCount(line)
      net += Number(line.lineTotalInr) || 0
    }
    weight = pdfFooterTotalWeightGm(lines, ratesUnfixed, slab)
    if (net > 0) {
      if (gstOn) {
        subtotal = Math.round(net / 1.03)
        gst = net - subtotal
      } else {
        subtotal = Math.round(net)
        gst = 0
      }
    }
  }

  const lineNetSum = lines.reduce((s, l) => s + (Number(l.lineTotalInr) || 0), 0)
  if (lineNetSum > 0 && Math.abs(lineNetSum - net) > 1) {
    net = lineNetSum
    if (subtotal > 0 && gst > 0) {
      const ratio = lineNetSum / (subtotal + gst)
      subtotal = Math.round(subtotal * ratio)
      gst = lineNetSum - subtotal
    } else if (gstOn) {
      subtotal = Math.round(net / 1.03)
      gst = net - subtotal
    } else {
      subtotal = Math.round(net)
      gst = 0
    }
  }

  if (!net && bill.total_inr) {
    net = Number(bill.total_inr) || 0
    if (gstOn) {
      subtotal = Math.round(net / 1.03)
      gst = net - subtotal
    } else {
      subtotal = Math.round(net)
      gst = 0
    }
  }

  const advance = Math.max(0, Number(session.advancePaidInr) || 0)
  const balanceDue = advance > 0 ? Math.max(0, net - advance) : undefined
  const collectedStored = Number(session.collectedAmountInr)
  const collectedAmount = Number.isFinite(collectedStored) ? collectedStored : undefined
  const explicitCash =
    session.cashDiscountInr != null && Number.isFinite(Number(session.cashDiscountInr))
      ? Number(session.cashDiscountInr)
      : null
  const linesNetBeforeSettlement =
    session.netTotalInr != null && Number.isFinite(Number(session.netTotalInr))
      ? Math.round(Number(session.netTotalInr))
      : net
  const settledNet =
    explicitCash != null
      ? erpSettledTotalInr(linesNetBeforeSettlement, explicitCash)
      : Number(bill.total_inr) > 0
        ? Math.round(Number(bill.total_inr))
        : linesNetBeforeSettlement
  if (settledNet !== linesNetBeforeSettlement && linesNetBeforeSettlement > 0) {
    const ratio = settledNet / linesNetBeforeSettlement
    subtotal = Math.round(subtotal * ratio)
    gst = gstOn ? settledNet - subtotal : 0
    if (!gstOn) subtotal = settledNet
    net = settledNet
  } else if (settledNet > 0 && net !== settledNet) {
    net = settledNet
    if (gstOn) {
      subtotal = Math.round(net / 1.03)
      gst = net - subtotal
    } else {
      subtotal = Math.round(net)
      gst = 0
    }
  }

  const discountSummary = computeBillingDiscountSummary({
    netTotal: linesNetBeforeSettlement,
    collectedAmount: collectedAmount ?? null,
    explicitCashDiscountInr: explicitCash,
    lines: enriched,
    rateSlab: slab,
    silverPerG,
    displayRates: baseRates,
  })

  const metalWt = pdfFooterWeightByMetal(lines, ratesUnfixed, slab)

  return {
    count,
    weight,
    goldWeightGm: metalWt.goldGm > 0 ? metalWt.goldGm : undefined,
    silverWeightGm: metalWt.silverGm > 0 ? metalWt.silverGm : undefined,
    subtotal,
    gst,
    net,
    mcTotal: mcTotal > 0 ? mcTotal : undefined,
    advancePaid: advance > 0 ? advance : undefined,
    balanceDue,
    collectedAmount,
    mcDiscount: discountSummary.mcDiscountInr > 0 ? discountSummary.mcDiscountInr : undefined,
    cashDiscount:
      explicitCash != null && discountSummary.cashDiscountInr !== 0
        ? discountSummary.cashDiscountInr
        : undefined,
    billingDiscount:
      discountSummary.totalDiscountInr !== 0 ? discountSummary.totalDiscountInr : undefined,
    paymentMethod: session.paymentMethod || undefined,
    mixedCash:
      session.cashAmountInr != null && Number.isFinite(Number(session.cashAmountInr))
        ? Number(session.cashAmountInr)
        : undefined,
    mixedOnline:
      session.onlineAmountInr != null && Number.isFinite(Number(session.onlineAmountInr))
        ? Number(session.onlineAmountInr)
        : undefined,
    mixedCard:
      session.cardAmountInr != null && Number.isFinite(Number(session.cardAmountInr))
        ? Number(session.cardAmountInr)
        : undefined,
  }
}

export async function resolveErpLineImages(lines: ErpBillLine[]): Promise<ErpBillLine[]> {
  const needIdx: number[] = []
  const keys: Record<string, unknown>[] = []
  lines.forEach((line, i) => {
    if (line.imageUrl) return
    needIdx.push(i)
    keys.push({
      barcode: line.barcode || line.code,
      sku: line.sku,
      style_code: line.style_code,
      item_code: line.item_code,
      metal_type: line.metal_type,
      product_name: line.name,
    })
  })
  if (!needIdx.length) return lines

  try {
    const res = await axios.post<{ images: (string | null)[] }>(
      '/api/reseller/erp/products/resolve-images',
      { keys },
    )
    const images = res.data.images || []
    const out = lines.map((l) => ({ ...l }))
    needIdx.forEach((lineIdx, k) => {
      const url = images[k]
      if (url) out[lineIdx] = { ...out[lineIdx], imageUrl: url }
    })
    return out
  } catch {
    return lines
  }
}

export function erpLinesToPdfItems(lines: ErpBillLine[]): ItemWithPdfImage[] {
  return lines.map((line) => {
    const code = line.barcode || line.code || ''
    const wt = line.weightGm
    return {
      barcode: code,
      sku: line.sku,
      item_name: line.name,
      name: line.name,
      style_code: line.style_code,
      metal_type: line.metal_type || 'silver',
      net_weight: wt ?? undefined,
      net_wt: wt ?? undefined,
      purity: line.purity ?? undefined,
      wastage_pct: line.wastage_pct ?? undefined,
      mc_rate: line.mc_rate ?? undefined,
      mc_type: line.mc_type ?? undefined,
      stone_charges: line.stone_charges ?? 0,
      box_charges: line.box_charges ?? 0,
      fixed_price: line.fixed_price ?? undefined,
      size: line.size ?? undefined,
      pcs: line.qty ?? 1,
      image_url: line.imageUrl ?? undefined,
      shareCatalogQty: line.qty ?? 1,
      shareCatalogDisplayTitle: line.name,
      shareCatalogSize: line.size ?? null,
      shareCatalogWeightLabel: wt != null ? `${wt} gm` : null,
      shareCatalogUnitTotalInr: line.lineTotalInr ?? null,
      shareCatalogLineTotalInr: line.lineTotalInr ?? null,
      shareCatalogMcRate: line.mc_rate ?? null,
      shareCatalogMcType: line.mc_type ?? null,
      erpRateLocked: isLineRateUnfixed(line),
      erpRatePerGram:
        Number(line.ratePerGram) > 0 ? (line.ratePerGram ?? null) : null,
    } as ItemWithPdfImage
  })
}

export function buildErpQuoteWhatsAppMessage(_params: {
  brandLabel: string
  bill: ErpBill
  customerName?: string | null
  mobile?: string | null
  filename: string
}): string {
  return ''
}

export function erpCustomerWhatsAppHref(mobile: string | null | undefined, text: string): string | null {
  return customerWhatsAppHref(mobile, text)
}

/** True when quotation PDF should show RATE UNFIX badge. */
export function billRatesUnfixed(bill: ErpBill): boolean {
  const lines = bill.lines ?? []
  if (lines.length) return billLinesRatesUnfixed(lines)
  const session = bill.session as { ratesUnfixed?: boolean } | null | undefined
  return !!session?.ratesUnfixed
}
