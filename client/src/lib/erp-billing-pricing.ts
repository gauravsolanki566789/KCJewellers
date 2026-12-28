import {
  calculateBreakdownWithSlab,
  parseResellerSlabSettings,
  tierSettingsForSlab,
  type CatalogSlabKind,
  type ResellerSlabSettings,
  type SharedCatalogSlabContext,
} from '@/lib/catalog-slab-pricing'
import {
  applyBillingSlabToLine,
  applyPieceSlabToLine,
  computeErpPieceSlabBreakdown,
  lineHasPieceSlabFields,
  pieceSlabBillableWeight,
  pieceSlabMcRate,
  pieceSlabMetalFraction,
  resolveErpLineSilverMetalRatePerG,
  resolveErpSilverMetalRatePerG,
} from '@/lib/erp-piece-slab-pricing'
import { erpLineNetWeightGm, lineHasMetalSlabPctInput } from '@/lib/erp-metal-slab-field'
import { normalizeErpBillMetalType, withNormalizedErpMetalType } from '@/lib/erp-bill-metal-type'
import { applyGiftMrpPieceRate } from '@/lib/erp-gift-mrp-pricing'
import { computeOldExchangeBreakdown, isOldExchangeManualLine } from '@/lib/erp-old-exchange-pricing'
import {
  computeManualAsLineBreakdown,
  erpSilverBillWastagePct,
  isManualArticlesOrJewelleryLine,
} from '@/lib/erp-manual-as-line-pricing'
import {
  erpCatalogMcPerUnit,
  erpEffectiveMcPerUnit,
} from '@/lib/erp-mc-slab-effective'
import {
  isFixedPriceCatalogItem,
  isGiftingItem,
  isMcPerPiece,
  type Item,
  type PriceBreakdown,
} from '@/lib/pricing'
import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'

export type ErpRateSlab = 'R' | 'R1' | 'W' | 'F' | 'Q'

/** W / R1 / F — slab-specific MC from stock; hide catalogue “rate ₹” discount footer. */
export function isWholesalePieceSlab(slab: ErpRateSlab): boolean {
  return slab === 'W' || slab === 'R1' || slab === 'F'
}

/** Slabs that use session wholesale gold/silver ₹/g (modal on switch). */
export function erpSlabUsesWholesaleMetal(slab: ErpRateSlab): boolean {
  return slab === 'R1' || slab === 'W' || slab === 'F'
}

export const ERP_BILLING_SLAB_OPTIONS: { value: ErpRateSlab; label: string }[] = [
  { value: 'R', label: 'R' },
  { value: 'R1', label: 'R1' },
  { value: 'W', label: 'W' },
  { value: 'F', label: 'F' },
  { value: 'Q', label: 'RQUOTE' },
]

/** Slab R quote — full retail silver/MC/MRP, no Slab R catalogue discounts. */
export function isRetailQuoteSlab(slab: ErpRateSlab): boolean {
  return slab === 'Q'
}

export function normalizeErpRateSlab(raw: unknown): ErpRateSlab {
  const s = String(raw || 'R').trim().toUpperCase().replace(/^SLAB\s*/, '')
  if (s === 'Q' || s === 'RQUOTE' || s === 'RQ') return 'Q'
  if (s === 'R1') return 'R1'
  if (s === 'W' || s === 'WHOLESALE') return 'W'
  if (s === 'F') return 'F'
  return 'R'
}

export function rateSlabDisplayLabel(slab: ErpRateSlab): string {
  if (slab === 'Q') return 'RQUOTE'
  return slab
}

export function mcSlabFieldForBillingSlab(
  slab: ErpRateSlab,
): 'mc_rate_slab_r' | 'mc_rate_slab_r1' | 'mc_rate_slab_w' | 'mc_rate_slab_f' {
  if (slab === 'R1') return 'mc_rate_slab_r1'
  if (slab === 'W') return 'mc_rate_slab_w'
  if (slab === 'F') return 'mc_rate_slab_f'
  return 'mc_rate_slab_r'
}

export function erpSlabToKind(slab: ErpRateSlab): CatalogSlabKind {
  if (slab === 'R1') return 'slab_r1'
  if (slab === 'W') return 'slab_w'
  if (slab === 'F') return 'slab_f'
  if (isRetailQuoteSlab(slab)) return 'standard'
  return 'slab_r'
}

/** Parse rate slab from legacy bill notes (`Rate slab W · address`). */
export function parseRateSlabFromNotes(notes?: string | null): ErpRateSlab | null {
  const m = String(notes || '').match(/Rate slab\s+(RQUOTE|RQ|R1|[RWFQ])\b/i)
  if (!m) return null
  return normalizeErpRateSlab(m[1])
}

/** Silver gift catalogue rows (SILVER GIFT ITEMS / GIFT ITEMS) — match storefront slab pricing. */
export function isSilverGiftStockLine(line: ErpBillLine): boolean {
  const sku = String(line.sku || '').toUpperCase()
  const style = String(line.style_code || '').toUpperCase()
  const inv = String(line.invoice_item_name || '').toUpperCase()
  return sku.includes('GIFT') || style.includes('GIFT ITEM') || inv.includes('GIFT ITEM')
}

export function lineToItem(line: ErpBillLine, slab: ErpRateSlab = 'R'): Item {
  const metal_type = normalizeErpBillMetalType(line)
  const netGm = erpLineNetWeightGm(line, slab)
  return {
    barcode: line.barcode || line.code,
    sku: line.sku,
    item_name: line.name,
    style_code: line.style_code,
    metal_type,
    net_weight: netGm > 0 ? netGm : line.weightGm ?? line.originalWeightGm ?? undefined,
    net_wt: netGm > 0 ? netGm : line.weightGm ?? line.originalWeightGm ?? undefined,
    purity: line.purity ?? 925,
    wastage_pct: line.wastage_pct ?? undefined,
    mc_rate: line.mc_rate ?? undefined,
    mc_type: line.mc_type ?? undefined,
    stone_charges: line.stone_charges ?? 0,
    stone_wt: line.stone_wt ?? undefined,
    box_charges: line.box_charges ?? 0,
    fixed_price: line.fixed_price ?? undefined,
    size: line.size ?? undefined,
    pcs: line.qty ?? 1,
  }
}

export function buildSlabContext(
  slab: ErpRateSlab,
  settings: ResellerSlabSettings,
  wholesaleGold?: number | null,
  wholesaleSilver?: number | null,
  metalType?: string | null,
  goldSlabRShowMc = true,
): SharedCatalogSlabContext {
  const kind = erpSlabToKind(slab)
  return {
    kind,
    settings: tierSettingsForSlab(settings, kind, metalType),
    allSettings: settings,
    wholesaleGoldRatePerG: wholesaleGold ?? null,
    wholesaleSilverRatePerG: wholesaleSilver ?? null,
    goldSlabRUseMcPricing: goldSlabRShowMc !== false,
  }
}

export function computeLineTotal(
  line: ErpBillLine,
  displayRates: unknown,
  slab: ErpRateSlab,
  slabSettings: ResellerSlabSettings,
  wholesaleGold?: number | null,
  wholesaleSilver?: number | null,
  goldPerG = 0,
  silverPerG = 0,
): number {
  return computeLineBreakdown(
    line,
    displayRates,
    slab,
    slabSettings,
    wholesaleGold,
    wholesaleSilver,
    goldPerG,
    silverPerG,
  ).total
}

type RateRow = { metal_type?: string; display_rate?: number; sell_rate?: number }

/**
 * Apply per-line Rate column override only when the user locked the rate.
 * Auto-shown slab rates (e.g. 245 = 250−5) must NOT feed back into slab math
 * or the silver offset is applied twice.
 */
export function resolveLineDisplayRates(
  line: ErpBillLine,
  displayRates: unknown,
  goldPerG = 0,
  silverPerG = 0,
): unknown {
  const base: RateRow[] =
    Array.isArray(displayRates) && displayRates.length
      ? (displayRates as RateRow[]).map((r) => ({ ...r }))
      : (perGramToDisplayRates(goldPerG, silverPerG) as RateRow[])

  if (!line.rateLocked || line.ratePerGram == null || !Number.isFinite(line.ratePerGram)) {
    return base
  }

  const metal = String(line.metal_type || '').toLowerCase()
  const rate = Number(line.ratePerGram)

  if (metal.startsWith('gold')) {
    const p = Number(line.purity) || 75
    let key = 'gold'
    if ((p >= 74 && p <= 76) || Math.abs(p - 75) < 1.5) key = 'gold_18k'
    else if ((p >= 90 && p <= 93) || Math.abs(p - 91.6) < 1.5) key = 'gold_22k'
    const idx = base.findIndex((r) => (r.metal_type || '').toLowerCase() === key)
    const display_rate = Math.round(rate * 10)
    if (idx >= 0) base[idx] = { ...base[idx], display_rate }
    else base.push({ metal_type: key, display_rate })
    return base
  }

  if (metal.startsWith('silver')) {
    const idx = base.findIndex((r) => (r.metal_type || '').toLowerCase() === 'silver')
    const display_rate = Math.round(rate * 1000)
    if (idx >= 0) base[idx] = { ...base[idx], display_rate }
    else base.push({ metal_type: 'silver', display_rate })
  }

  return base
}

/** Weight-based silver gift stock (catalogue MC + metal, not flat MRP × qty). */
export function isWeightBasedSilverGiftLine(line: ErpBillLine): boolean {
  if (!isSilverGiftStockLine(line)) return false
  const wt = Number(line.weightGm ?? line.originalWeightGm ?? 0)
  if (wt <= 0) return false
  const metal = String(line.metal_type || '').toLowerCase()
  if (isGiftingItem({ metal_type: metal } as Item)) return false
  return metal.startsWith('silver')
}

/** Weight-based silver gift stock billed with MC/GM (combined ₹/g × net wt). */
export function isSilverGiftMcGmLine(line: ErpBillLine): boolean {
  if (!isWeightBasedSilverGiftLine(line)) return false
  return !isMcPerPiece(line.mc_type)
}

function computeSilverGiftMcGmBreakdown(
  line: ErpBillLine,
  slab: ErpRateSlab,
  slabSettings: ResellerSlabSettings,
  silverPerG: number,
  wholesaleSilver?: number | null,
  gstPct = 3,
): PriceBreakdown {
  const netWt = erpLineNetWeightGm(line, slab) || 0
  const qty = Math.max(1, Number(line.qty) || 1)
  const wastPct = erpSilverBillWastagePct(line)
  let billWt = netWt
  if (wastPct > 0) {
    billWt = Math.round(netWt * (1 + wastPct / 100) * 1000) / 1000
  }
  const tier = tierSettingsForSlab(slabSettings, erpSlabToKind(slab), line.metal_type)
  const silverOffset =
    slab === 'R' ? Math.max(0, Number(tier.silver_rate_offset_per_g) || 0) : 0
  const metalRate = resolveErpLineSilverMetalRatePerG(
    line,
    slab,
    silverPerG,
    wholesaleSilver,
    silverOffset,
  )
  const mcBase = erpCatalogMcPerUnit(line) || Number(line.mc_rate) || 0
  const mcPerG = erpEffectiveMcPerUnit(line, slab, slabSettings) || mcBase
  const mcDisc =
    mcBase > mcPerG && mcBase > 0 ? Math.round((1 - mcPerG / mcBase) * 100) : 0
  const metalPart = Math.round(metalRate * billWt * qty)
  const mc = Math.round(mcPerG * billWt * qty * 100) / 100
  const taxable = metalPart + mc
  const totalWithGst = Math.round(taxable * (1 + gstPct / 100))
  const gstAmt = totalWithGst - taxable
  const box = Number(line.box_charges || 0) || 0
  const total = totalWithGst + box
  return {
    metal: metalPart,
    mc,
    stone: 0,
    cgst: gstAmt / 2,
    sgst: gstAmt / 2,
    taxable,
    total,
    rate_per_gram: metalRate,
    net_weight: netWt,
    billable_weight_gm: billWt,
    wastage_pct: wastPct > 0 ? wastPct : undefined,
    mc_before_discount:
      mcDisc > 0 && mcBase > mcPerG ? Math.round(mcBase * billWt * qty) : undefined,
    mc_discount_pct: mcDisc > 0 && mcBase > mcPerG ? mcDisc : undefined,
  }
}

/** Weight-based silver billing — not flat MRP (incl. SILVER JEWELLERY gift-style SKUs on silver metal). */
export function shouldUseWeightSilverNotMrp(line: ErpBillLine): boolean {
  if (isWeightBasedSilverGiftLine(line)) return true
  const metal = String(line.metal_type || '').toLowerCase()
  if (isGiftingItem({ metal_type: metal } as Item)) return false
  if (!metal.startsWith('silver')) return false
  const wt = Number(line.originalWeightGm ?? line.weightGm ?? 0) || 0
  return wt > 0
}

export function applyInvoiceItemMrpMode(line: ErpBillLine, mrpNames: Set<string>): ErpBillLine {
  const name = String(line.invoice_item_name || line.name || '').trim().toUpperCase()
  const fromInvoice = mrpNames.has(name)
  const item = lineToItem(line)
  const wt = Number(line.originalWeightGm ?? line.weightGm ?? 0) || 0
  const fixedGiftStock = isFixedPriceCatalogItem(item) && wt <= 0 && Number(item.fixed_price ?? 0) > 0
  if (!fromInvoice && !fixedGiftStock) return line
  if (shouldUseWeightSilverNotMrp(line)) {
    return { ...line, mrpMode: false, mrpListPrice: line.mrpListPrice ?? null }
  }
  const list =
    Number(line.mrpListPrice) > 0
      ? Number(line.mrpListPrice)
      : Number(line.fixed_price ?? 0) || 0
  return {
    ...line,
    mrpMode: true,
    mrpListPrice: list > 0 ? list : line.mrpListPrice ?? null,
  }
}

/** Gift / MRP / fixed piece-rate rows (qty × fixed price, no weight-based metal math). */
export function isShippingChargeLine(line: ErpBillLine): boolean {
  return line.manualCategory === 'shipping'
}

export function erpLineTagPcs(line: ErpBillLine): number | null {
  const t = Number(line.tag_pcs)
  if (Number.isFinite(t) && t > 0) return t
  return null
}

export function isOpenEstimateBillType(billType: string | null | undefined): boolean {
  return String(billType || '').trim().toLowerCase() === 'estimate'
}

/** Grid / PDF PCS column — estimates may show tag PCS while billing still uses `qty`. */
export function erpLineDisplayPcs(line: ErpBillLine, opts?: { estimate?: boolean }): number {
  if (opts?.estimate) {
    const tag = erpLineTagPcs(line)
    if (tag != null) return tag
  }
  if (line.manualCategory === 'gift' || line.mrpMode) {
    const parsed = Number(line.qty)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
    return 0
  }
  return line.qty ?? 1
}

/** PCS for footer / PDF item counts — shipping and zero-qty gift rows do not add. */
export function erpLineBillPieceCount(line: ErpBillLine): number {
  if (isShippingChargeLine(line)) return 0
  const parsed = Number(line.qty)
  if (Number.isFinite(parsed) && parsed > 0) return parsed
  if (line.manualCategory === 'gift' || line.mrpMode) {
    const pieceRate = Number(line.unitInr ?? line.fixed_price ?? 0) || 0
    const wt = Number(line.weightGm ?? line.originalWeightGm ?? 0) || 0
    if (pieceRate > 0 && wt <= 0) return 0
  }
  return 1
}

/** Multiplier for piece-priced line ₹ totals (shipping bills once when PCS is 0). */
export function erpLinePiecePricingMultiplier(line: ErpBillLine): number {
  if (isShippingChargeLine(line)) {
    const parsed = Number(line.qty)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
    return 1
  }
  const pcs = erpLineBillPieceCount(line)
  return pcs > 0 ? pcs : 1
}

export function isPiecePricedBillLine(line: ErpBillLine): boolean {
  if (isShippingChargeLine(line)) return true
  if (shouldUseWeightSilverNotMrp(line)) return false
  if (line.mrpMode) {
    const list = Number(line.mrpListPrice ?? 0)
    const fixed = Number(line.fixed_price ?? line.unitInr ?? 0)
    if (list > 0 || fixed > 0) return true
  }
  const wt = Number(line.originalWeightGm ?? line.weightGm ?? 0) || 0
  const mcType = String(line.mc_type || '').toUpperCase()
  if (mcType.includes('FIXED')) {
    const rate = Number(line.fixed_price ?? line.unitInr ?? line.mc_rate ?? 0)
    if (rate > 0 && wt <= 0) return true
  }
  const item = lineToItem(line)
  if (isFixedPriceCatalogItem(item) && Number(item.fixed_price ?? 0) > 0) return true
  if (line.mrpMode) return true
  if (line.manualCategory === 'gift') {
    const wt = Number(line.weightGm ?? line.originalWeightGm ?? 0)
    const metal = String(line.metal_type || '').toLowerCase()
    if (wt > 0 && metal.startsWith('silver') && isSilverGiftStockLine(line)) return false
    const pieceRate = Number(line.unitInr ?? line.fixed_price ?? 0)
    return pieceRate > 0 && wt <= 0
  }
  const pieceRate = Number(line.unitInr ?? line.fixed_price ?? 0)
  return pieceRate > 0 && wt <= 0
}

export const ERP_LINE_GST_PCT = 3

/** Bill-level GST toggle — when false, line net equals taxable (no 3% add-on). */
export function erpBillGstPct(gstEnabled?: boolean | null): number {
  return gstEnabled === false ? 0 : ERP_LINE_GST_PCT
}

export function applyGstToBreakdown(bd: PriceBreakdown, gstPct: number): PriceBreakdown {
  const taxable = Math.round(bd.taxable)
  if (gstPct <= 0) {
    return { ...bd, taxable, total: taxable, cgst: 0, sgst: 0 }
  }
  if (bd.total === taxable && (bd.cgst || 0) === 0 && (bd.sgst || 0) === 0) {
    const total = Math.round(taxable * (1 + gstPct / 100))
    const gstAmt = total - taxable
    return { ...bd, taxable, total, cgst: gstAmt / 2, sgst: gstAmt / 2 }
  }
  return bd
}

/** Extra ₹ added on top of weight-based metal + MC (not MRP-only rows). */
export function erpAdditiveFixedChargeInr(line: ErpBillLine): number {
  if (isPiecePricedBillLine(line)) return 0
  const fixed = Number(line.fixed_price ?? 0) || 0
  if (fixed <= 0) return 0
  const wt = Number(line.originalWeightGm ?? line.weightGm ?? 0) || 0
  return wt > 0 ? fixed : 0
}

function appendTaxableExtraToBreakdown(
  bd: PriceBreakdown,
  extra: number,
  gstPct = ERP_LINE_GST_PCT,
): PriceBreakdown {
  if (extra <= 0) return bd
  const taxable = Math.round(bd.taxable + extra)
  if (gstPct <= 0) {
    return { ...bd, taxable, total: taxable, cgst: 0, sgst: 0 }
  }
  const total = Math.round(taxable * (1 + gstPct / 100))
  const gstAmt = total - taxable
  return { ...bd, taxable, total, cgst: gstAmt / 2, sgst: gstAmt / 2 }
}

function finalizeWeightBasedBreakdown(
  line: ErpBillLine,
  bd: PriceBreakdown,
  gstPct = ERP_LINE_GST_PCT,
): PriceBreakdown {
  const extra = erpAdditiveFixedChargeInr(line)
  if (extra > 0) return appendTaxableExtraToBreakdown(bd, extra, gstPct)
  if (gstPct <= 0) return applyGstToBreakdown(bd, 0)
  return bd
}

/** Slab R retail markdown — not when W/F, metal %, or a locked row rate already set the price. */
function shouldSkipRetailSilverRateMarkdown(line: ErpBillLine, slab: ErpRateSlab): boolean {
  if (slab !== 'R') return true
  if (line.rateLocked && Number(line.ratePerGram) > 0) return true
  if (lineHasMetalSlabPctInput(line, slab)) return true
  if (lineHasPieceSlabFields(line) && pieceSlabMetalFraction(line, slab) < 0.999) return true
  return false
}

/** Weight-based silver: fixed in taxable, then subtract live-vs-line silver rate discount before GST. */
function finalizeSilverBillLineBreakdown(
  line: ErpBillLine,
  bd: PriceBreakdown,
  silverPerG: number,
  slab: ErpRateSlab = 'R',
  gstPct = ERP_LINE_GST_PCT,
): PriceBreakdown {
  let next = finalizeWeightBasedBreakdown(line, bd, gstPct)
  if (isManualArticlesOrJewelleryLine(line) || isPiecePricedBillLine(line)) return next
  if (isSilverGiftStockLine(line) || isSilverGiftMcGmLine(line)) return next
  if (shouldSkipRetailSilverRateMarkdown(line, slab)) return next
  const metal = String(line.metal_type || '').toLowerCase()
  if (!metal.startsWith('silver')) return next
  const wt =
    Number(bd.billable_weight_gm ?? line.originalWeightGm ?? line.weightGm) || 0
  const rate = Number(line.ratePerGram ?? bd.rate_per_gram)
  if (wt <= 0 || !Number.isFinite(rate) || rate <= 0 || silverPerG <= rate) {
    return applyGstToBreakdown(next, gstPct)
  }
  const metalDisc = Math.round((silverPerG - rate) * wt)
  const net = Math.max(0, next.taxable - metalDisc)
  return applyGstToBreakdown({ ...next, taxable: net }, gstPct)
}

export function applyPiecePricedLineCalc(line: ErpBillLine, gstEnabled = true): ErpBillLine {
  const parsed = Number(line.qty)
  const slabPer = Number(line.unitInr ?? line.fixed_price ?? 0) || 0
  const customPer = Number(line.fixed_price_r ?? 0) || 0
  const shipping = isShippingChargeLine(line)
  const pieceRate = shipping
    ? Number(line.fixed_price ?? line.unitInr ?? 0) || 0
    : customPer > 0
      ? customPer
      : slabPer > 0
        ? slabPer
        : Number(line.ratePerGram ?? line.mc_rate) || 0
  const isGift = line.manualCategory === 'gift' || !!line.mrpMode
  let qty: number
  if (shipping) {
    qty = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
  } else {
    qty = Number.isFinite(parsed) && parsed > 0 ? parsed : isGift ? 0 : 1
    if (pieceRate > 0 && qty <= 0 && (line.mrpMode || isFixedPriceCatalogItem(lineToItem(line)))) {
      qty = 1
    }
  }
  const billQty = shipping ? erpLinePiecePricingMultiplier({ ...line, qty }) : qty
  const box = Number(line.box_charges || 0) || 0
  const taxable = Math.round((billQty * pieceRate + box) * 100) / 100
  const gstPct = shipping ? 0 : erpBillGstPct(gstEnabled)
  /** Gift / MRP slab prices from catalogue already include 3% GST in the piece rate. */
  if ((line.manualCategory === 'gift' || line.mrpMode) && !shipping && pieceRate > 0) {
    return {
      ...line,
      qty,
      unitInr: pieceRate,
      lineTotalInr: taxable,
    }
  }
  const total =
    gstPct > 0 ? Math.round(taxable * (1 + gstPct / 100)) : Math.round(taxable)
  return {
    ...line,
    qty,
    unitInr: pieceRate > 0 ? pieceRate : line.unitInr,
    lineTotalInr: total,
  }
}

export type ComputeLineBreakdownOpts = {
  /** Custom ₹/g from SSR — do not subtract slab R silver offset again. */
  literalCustomMetalRate?: boolean
  /** When false, row net = subtotal (no GST). */
  gstEnabled?: boolean
}

/** Slab R silver offset (e.g. −5 ₹/g) must be on the line before manual A/S math runs. */
function erpManualLineWithSlabRetailSilverRate(
  line: ErpBillLine,
  slab: ErpRateSlab,
  silverPerG: number,
  slabSettings: ResellerSlabSettings,
  wholesaleSilver?: number | null,
  literalCustomMetalRate?: boolean,
): ErpBillLine {
  if (literalCustomMetalRate) return line
  if (line.rateLocked && Number(line.ratePerGram) > 0) return line
  const silverMetal = String(line.metal_type || '').toLowerCase().startsWith('silver')
  const silverOffset =
    slab === 'R' ? Math.max(0, Number(slabSettings.slab_r?.silver_rate_offset_per_g) || 0) : 0
  if (!silverMetal || slab !== 'R' || silverOffset <= 0) return line
  return {
    ...line,
    ratePerGram: resolveErpSilverMetalRatePerG(
      slab,
      silverPerG,
      wholesaleSilver,
      silverOffset,
    ),
  }
}

export function computeLineBreakdown(
  line: ErpBillLine,
  displayRates: unknown,
  slab: ErpRateSlab,
  slabSettings: ResellerSlabSettings,
  wholesaleGold?: number | null,
  wholesaleSilver?: number | null,
  goldPerG = 0,
  silverPerG = 0,
  goldSlabRShowMc = true,
  opts?: ComputeLineBreakdownOpts,
) {
  line = withNormalizedErpMetalType(line)
  const gstPct = erpBillGstPct(opts?.gstEnabled)
  if (isOldExchangeManualLine(line)) {
    return computeOldExchangeBreakdown(line)
  }
  if (isSilverGiftMcGmLine(line)) {
    const bd = computeSilverGiftMcGmBreakdown(
      line,
      slab,
      slabSettings,
      silverPerG,
      wholesaleSilver,
      gstPct,
    )
    return finalizeWeightBasedBreakdown(line, bd, gstPct)
  }

  if (
    isManualArticlesOrJewelleryLine(line) ||
    (isWeightBasedSilverGiftLine(line) && isMcPerPiece(line.mc_type))
  ) {
    const manualLine = erpManualLineWithSlabRetailSilverRate(
      line,
      slab,
      silverPerG,
      slabSettings,
      wholesaleSilver,
      opts?.literalCustomMetalRate,
    )
    return computeManualAsLineBreakdown(
      manualLine,
      slab,
      silverPerG,
      goldPerG,
      wholesaleSilver,
      wholesaleGold,
      gstPct,
      slabSettings,
      displayRates,
    )
  }

  if (isPiecePricedBillLine(line)) {
    const withMrp = applyGiftMrpPieceRate(line, slab, slabSettings)
    const priced = applyPiecePricedLineCalc(withMrp, opts?.gstEnabled !== false)
    const total = Number(priced.lineTotalInr) || 0
    if (gstPct <= 0) {
      const taxable = Math.round(total)
      return {
        metal: 0,
        mc: 0,
        stone: Number(line.box_charges || 0) || 0,
        cgst: 0,
        sgst: 0,
        taxable,
        total: taxable,
      } satisfies PriceBreakdown
    }
    const taxable = total / (1 + gstPct / 100)
    const gstAmt = total - taxable
    return {
      metal: 0,
      mc: 0,
      stone: Number(line.box_charges || 0) || 0,
      cgst: gstAmt / 2,
      sgst: gstAmt / 2,
      taxable,
      total,
    } satisfies PriceBreakdown
  }

  const metal = String(line.metal_type || '').toLowerCase()
  const netForBill = erpLineNetWeightGm(line, slab)
  const slabLine = {
    ...line,
    originalWeightGm: netForBill > 0 ? netForBill : (line.weightGm ?? line.originalWeightGm),
    weightGm: netForBill > 0 ? netForBill : (line.weightGm ?? line.originalWeightGm),
  }
  const useStockPieceSlab =
    !slabLine.manualEntry &&
    lineHasPieceSlabFields(slabLine) &&
    metal.startsWith('silver') &&
    !isSilverGiftStockLine(slabLine)
  if (useStockPieceSlab) {
    const adjusted = applyPieceSlabToLine(slabLine, slab)
    const tier = tierSettingsForSlab(slabSettings, erpSlabToKind(slab), line.metal_type)
    const silverOffset = opts?.literalCustomMetalRate
      ? 0
      : slab === 'R'
        ? Math.max(0, Number(tier.silver_rate_offset_per_g) || 0)
        : 0
    const effMc = erpEffectiveMcPerUnit(adjusted, slab, slabSettings)
    const mcDisc =
      effMc > 0 ? 0 : Math.max(0, Number(tier.mc_gm_discount_pct ?? 0) || 0)
    let bd = computeErpPieceSlabBreakdown(
      adjusted,
      slab,
      silverPerG,
      wholesaleSilver,
      gstPct,
      silverOffset,
      mcDisc,
      effMc > 0 ? effMc : null,
    )
    const catalogMc = erpCatalogMcPerUnit(adjusted)
    if (catalogMc > effMc && effMc > 0 && bd.mc > 0) {
      const qty = Math.max(1, Number(adjusted.qty) || 1)
      const mcWt = !isMcPerPiece(adjusted.mc_type)
        ? Number(bd.net_weight ?? adjusted.originalWeightGm ?? adjusted.weightGm) || 0
        : 0
      const mcBefore = isMcPerPiece(adjusted.mc_type)
        ? Math.round(catalogMc * qty)
        : mcWt > 0
          ? Math.round(catalogMc * mcWt * qty)
          : 0
      if (mcBefore > bd.mc) {
        bd = {
          ...bd,
          mc_before_discount: mcBefore,
          mc_discount_pct:
            catalogMc > 0
              ? Math.round((1 - effMc / catalogMc) * 100)
              : bd.mc_discount_pct,
        }
      }
    }
    bd = finalizeSilverBillLineBreakdown(line, bd, silverPerG, slab, gstPct)
    const box = Number(line.box_charges || 0) || 0
    if (box <= 0) return bd
    const taxable = bd.taxable + box
    return applyGstToBreakdown({ ...bd, taxable }, gstPct)
  }

  let item = lineToItem(slabLine, slab)
  if (metal.startsWith('silver')) {
    const silverWast = erpSilverBillWastagePct(slabLine)
    item = {
      ...item,
      wastage_pct: silverWast > 0 ? silverWast : undefined,
      gross_weight: undefined,
    }
  }
  const effMc = erpEffectiveMcPerUnit(slabLine, slab, slabSettings)
  if (effMc > 0) item = { ...item, mc_rate: effMc }
  const ctx = buildSlabContext(
    slab,
    slabSettings,
    wholesaleGold,
    wholesaleSilver,
    line.metal_type,
    goldSlabRShowMc,
  )
  const rates = resolveLineDisplayRates(line, displayRates, goldPerG, silverPerG)
  let bd = calculateBreakdownWithSlab(item, rates, gstPct, ctx)
  bd = finalizeSilverBillLineBreakdown(line, bd, silverPerG, slab, gstPct)
  const box = Number(line.box_charges || 0) || 0
  if (box <= 0) return bd
  const taxable = bd.taxable + box
  return applyGstToBreakdown({ ...bd, taxable }, gstPct)
}

/** Rows that follow live gold/silver ₹/g when slab or wholesale rates change (unless rateLocked). */
export function shouldAutoSyncLineMetalRate(line: ErpBillLine): boolean {
  if (line.rateLocked) return false
  if (isPiecePricedBillLine(line)) return false
  const metal = String(line.metal_type || '').toLowerCase()
  if (line.manualEntry) {
    if (line.manualCategory === 'old') return !line.rateLocked
    return (
      metal.startsWith('gold') ||
      metal.startsWith('silver') ||
      line.manualCategory === 'articles' ||
      line.manualCategory === 'jewellery' ||
      line.manualCategory === 'gold_jewellery' ||
      line.manualCategory === 'bullion'
    )
  }
  return metal.startsWith('gold') || metal.startsWith('silver')
}

export function erpLiveMetalRatePerGram(
  line: ErpBillLine,
  slab: ErpRateSlab,
  goldPerG: number,
  silverPerG: number,
  wholesaleGold?: number | null,
  wholesaleSilver?: number | null,
  silverRateOffsetPerG = 0,
): number | null {
  const metal = String(line.metal_type || 'silver').toLowerCase()
  if (metal.startsWith('gold')) {
    if (erpSlabUsesWholesaleMetal(slab)) {
      const wh = wholesaleGold ?? goldPerG
      return wh > 0 ? wh : null
    }
    return goldPerG > 0 ? goldPerG : null
  }
  if (metal.startsWith('silver')) {
    return resolveErpLineSilverMetalRatePerG(
      line,
      slab,
      silverPerG,
      wholesaleSilver,
      silverRateOffsetPerG,
    )
  }
  return null
}

export function parseSlabSettingsFromUser(raw: unknown): ResellerSlabSettings {
  if (raw && typeof raw === 'object' && 'reseller_slab_settings' in (raw as object)) {
    return parseResellerSlabSettings(
      (raw as { reseller_slab_settings?: unknown }).reseller_slab_settings,
    )
  }
  return parseResellerSlabSettings(raw)
}

/** Extract editable ₹/g from display rates payload for UI. */
export function displayRatesToPerGram(displayRates: unknown): { gold: number; silver: number } {
  const arr = Array.isArray(displayRates) ? displayRates : []
  const silverRow = arr.find((r: { metal_type?: string }) => (r.metal_type || '').toLowerCase() === 'silver')
  const goldRow = arr.find((r: { metal_type?: string }) => (r.metal_type || '').toLowerCase() === 'gold')
  const silver = silverRow
    ? Number((silverRow as { display_rate?: number }).display_rate || 0) / 1000
    : 0
  const gold = goldRow ? Number((goldRow as { display_rate?: number }).display_rate || 0) / 10 : 0
  return { gold, silver }
}

/** Build display-rates array from per-gram overrides (billing session only). */
export function perGramToDisplayRates(goldPerG: number, silverPerG: number): unknown[] {
  return [
    { metal_type: 'gold', display_rate: Math.round(goldPerG * 10) },
    { metal_type: 'gold_22k', display_rate: Math.round(goldPerG * 10 * 0.916) },
    { metal_type: 'gold_18k', display_rate: Math.round(goldPerG * 10 * 0.75) },
    { metal_type: 'silver', display_rate: Math.round(silverPerG * 1000) },
  ]
}

export {
  applyBillingSlabToLine,
  applyPieceSlabToLine,
  lineHasPieceSlabFields,
  pieceSlabBillableWeight,
  pieceSlabMcRate,
  resolveErpSilverMetalRatePerG,
}
