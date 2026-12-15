import type { GstInvoiceItem } from '@/components/reseller/erp/ErpGstInvoiceItemsPanel'
import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
import {
  applyPieceSlabToLine,
  isShippingChargeLine,
  shouldUseWeightSilverNotMrp,
  type ErpRateSlab,
} from '@/lib/erp-billing-pricing'
import { lineHasFinishPicker } from '@/lib/erp-catalog-product'
import { generateManualBarcode } from '@/lib/erp-manual-barcode'
import {
  isManualGridFieldVisible,
  nextVisibleManualEntryField,
  type ManualBillGridField,
} from '@/lib/erp-metal-slab-field'

/** Scanner shortcut keys in billing → invoice item category */
export type BillingManualCategory =
  | 'articles'
  | 'jewellery'
  | 'gold_jewellery'
  | 'gold_articles'
  | 'bullion'
  | 'gift'
  | 'old'

const CATEGORY_LABELS: Record<BillingManualCategory, string[]> = {
  articles: ['SILVER ARTICLES', 'SILVER ARTICLE'],
  jewellery: ['SILVER JEWELLERY', 'SILVER JEWELRY'],
  gold_jewellery: ['GOLD JEWELLERY', 'GOLD JEWELRY'],
  gold_articles: ['GOLD ARTICLES', 'GOLD ARTICLE'],
  bullion: ['SILVER BAR', 'GRAINS', 'SILVER BULLION'],
  gift: ['GIFT ITEMS', 'GIFT ITEM'],
  old: ['SILVER JEWELLERY', 'SILVER JEWELRY'],
}

export const BILLING_SCAN_SHORTCUTS: Record<string, BillingManualCategory> = {
  A: 'articles',
  S: 'jewellery',
  B: 'bullion',
  G: 'gift',
  O: 'old',
}

export type BillingScanToken = BillingManualCategory | 'shipping'

export function resolveBillingScanShortcut(code: string): BillingScanToken | null {
  const key = code.trim().toUpperCase()
  if (key === 'SH') return 'shipping'
  if (key === 'GJ') return 'gold_jewellery'
  if (key === 'GA') return 'gold_articles'
  if (key.length !== 1) return null
  return BILLING_SCAN_SHORTCUTS[key] ?? null
}

export { isShippingChargeLine }

/** SH shortcut rows — show as gift items in grid, estimates, and PDFs (logic stays `manualCategory: shipping`). */
export const ERP_SHIPPING_SCAN_DISPLAY_NAME = 'GIFT ITEMS'

const SHIPPING_INVOICE_LABELS = ['GIFT ITEMS', 'GIFT ITEM', 'SHIPPING CHARGE', 'SHIPPING', 'DELIVERY CHARGE', 'COURIER']

export function erpShippingLineDisplayLabel(line: ErpBillLine): string {
  const inv = String(line.invoice_item_name || '').trim()
  if (inv) return inv
  return ERP_SHIPPING_SCAN_DISPLAY_NAME
}

export function erpBillLineNameDisplay(line: ErpBillLine): string {
  if (line.manualCategory === 'shipping') return erpShippingLineDisplayLabel(line)
  return String(line.name || '').trim() || '—'
}

export function erpBillLineSkuDisplay(line: ErpBillLine): string {
  if (line.manualCategory === 'shipping') return erpShippingLineDisplayLabel(line)
  return String(line.sku || '').trim() || '—'
}

/** Rewrite legacy SHIPPING CHARGE labels on saved bills when re-opened or printed. */
export function normalizeShippingLineDisplayFields(line: ErpBillLine): ErpBillLine {
  if (line.manualCategory !== 'shipping') return line
  const label = erpShippingLineDisplayLabel(line)
  return { ...line, name: label, sku: label }
}

export function isShippingStockLabel(
  productName?: string | null,
  sku?: string | null,
): boolean {
  const blob = `${productName || ''} ${sku || ''}`.trim().toUpperCase()
  if (!blob) return false
  return blob.includes('SHIPPING CHARGE') || blob === 'SHIPPING' || blob.startsWith('SHIPPING ')
}

export function findShippingInvoiceItem(items: GstInvoiceItem[]): GstInvoiceItem | null {
  const upper = SHIPPING_INVOICE_LABELS.map((x) => x.toUpperCase())
  for (const label of upper) {
    const hit = items.find((it) => it.name.trim().toUpperCase() === label)
    if (hit) return hit
  }
  for (const label of upper) {
    const hit = items.find((it) => it.name.trim().toUpperCase().includes(label.split(' ')[0]!))
    if (hit) return hit
  }
  return null
}

export const SHIPPING_ENTRY_FIELD_ORDER: ManualBillGridField[] = ['fixed_price', 'qty']

export function createShippingBillLine(
  invoiceItem: GstInvoiceItem,
  usedCodes: Iterable<string> = [],
): ErpBillLine {
  const lineId = generateManualBarcode(usedCodes)
  const display =
    String(invoiceItem.name || ERP_SHIPPING_SCAN_DISPLAY_NAME).trim() || ERP_SHIPPING_SCAN_DISPLAY_NAME
  return {
    name: display,
    code: lineId,
    barcode: lineId,
    sku: display,
    style_code: undefined,
    size: null,
    qty: 0,
    originalWeightGm: null,
    weightGm: null,
    gross_weight: null,
    bag_wt: null,
    bags: null,
    purity: null,
    wastage_pct: null,
    ratePerGram: null,
    mc_rate: null,
    mc_type: null,
    box_charges: 0,
    stone_charges: 0,
    metal_type: null,
    fixed_price: null,
    unitInr: null,
    mrpListPrice: null,
    mrpMode: false,
    stock_piece_id: null,
    lineTotalInr: null,
    invoice_item_name: invoiceItem.name,
    hsn_code: invoiceItem.hsn,
    manualEntry: true,
    manualEntryOpen: true,
    manualCategory: 'shipping',
  }
}

export function findInvoiceItemForCategory(
  category: BillingManualCategory,
  items: GstInvoiceItem[],
): GstInvoiceItem | null {
  const labels = CATEGORY_LABELS[category].map((x) => x.toUpperCase())
  for (const label of labels) {
    const hit = items.find((it) => it.name.trim().toUpperCase() === label)
    if (hit) return hit
  }
  for (const label of labels) {
    const hit = items.find((it) => it.name.trim().toUpperCase().includes(label.split(' ')[0]!))
    if (hit) return hit
  }
  return null
}

export function createManualBillLine(
  category: BillingManualCategory,
  invoiceItem: GstInvoiceItem,
  slab: ErpRateSlab = 'R',
  usedCodes: Iterable<string> = [],
  runningTagBarcode?: string | null,
): ErpBillLine {
  const tag = String(runningTagBarcode || '').trim()
  const lineId = tag || generateManualBarcode(usedCodes)
  const base: ErpBillLine = {
    name: '',
    code: lineId,
    barcode: tag,
    sku: undefined,
    style_code: undefined,
    size: null,
    qty: category === 'gift' ? 0 : 1,
    originalWeightGm: null,
    weightGm: null,
    gross_weight: null,
    bag_wt: null,
    bags: null,
    purity: null,
    wastage_pct: null,
    ratePerGram: null,
    mc_rate: null,
    mc_type: null,
    box_charges: 0,
    stone_charges: 0,
    metal_type:
      category === 'gift'
        ? null
        : category === 'gold_jewellery' || category === 'gold_articles'
          ? 'gold'
          : 'silver',
    fixed_price: null,
    unitInr: null,
    stock_piece_id: null,
    lineTotalInr: null,
    invoice_item_name: invoiceItem.name,
    hsn_code: invoiceItem.hsn,
    manualEntry: true,
    manualEntryOpen: true,
    manualCategory: category,
    mrpMode: undefined,
  }
  if (category === 'gift') return base
  if (category === 'old') {
    return {
      ...base,
      name: 'Old silver',
      qty: 1,
      metal_type: 'silver',
      manualCategory: 'old',
      oldDustStoneGm: null,
      oldExchangePct: 92,
      rateLocked: false,
    }
  }
  return applyPieceSlabToLine(base, slab)
}

/** Gift flow: SKU → Style → Product → Size → Finish → PCS */
export const GIFT_ENTRY_FIELD_ORDER: (keyof ErpBillLine)[] = [
  'sku',
  'style_code',
  'name',
  'size',
  'stone_charges',
  'qty',
  'fixed_price',
  'fixed_price_r',
]

/** A/S/B flow: SKU → Style → Product → Size → weights / rates → PCS */
export const MANUAL_ENTRY_FIELD_ORDER: ManualBillGridField[] = [
  'sku',
  'style_code',
  'name',
  'size',
  'weightGm',
  'gross_weight',
  'bags',
  'bag_wt',
  'metal_slab_pct',
  'purity',
  'wastage_pct',
  'ratePerGram',
  'mc_rate',
  'mc_rate_slab_r',
  'mc_type',
  'qty',
  'box_charges',
  'stone_charges',
  'metal_type',
  'fixed_price',
  'fixed_price_r',
]

export type DesignBillingProduct = {
  name: string
  image_url?: string | null
}

export type DesignBillingSku = {
  sku: string
  product_name?: string | null
  product_names?: DesignBillingProduct[]
  image_url?: string | null
}

export type DesignBillingStyle = {
  style_code: string
  skus: DesignBillingSku[]
}

export type FlatBillingSku = {
  sku: string
  style_code: string
  product_name?: string | null
  product_names?: DesignBillingProduct[]
  image_url?: string | null
}

function skuKey(sku: string): string {
  return sku.trim().toUpperCase()
}

/** Unique SKUs across styles — one L_STAND even if it exists under two styles. */
export function uniqueSkusFromCatalog(catalog: DesignBillingStyle[]): FlatBillingSku[] {
  const bySku = new Map<string, FlatBillingSku>()
  for (const s of catalog) {
    for (const sk of s.skus) {
      const key = skuKey(sk.sku)
      if (!key) continue
      const incoming: FlatBillingSku = {
        sku: sk.sku.trim(),
        style_code: s.style_code,
        product_name: sk.product_name,
        product_names: sk.product_names,
        image_url: sk.image_url,
      }
      const existing = bySku.get(key)
      if (!existing) {
        bySku.set(key, incoming)
        continue
      }
      const incomingScore = (incoming.product_names?.length ?? 0) + (incoming.product_name ? 1 : 0)
      const existingScore = (existing.product_names?.length ?? 0) + (existing.product_name ? 1 : 0)
      if (incomingScore > existingScore) bySku.set(key, incoming)
    }
  }
  return [...bySku.values()].sort((a, b) => a.sku.localeCompare(b.sku))
}

export function flatSkusFromCatalog(catalog: DesignBillingStyle[]): FlatBillingSku[] {
  return uniqueSkusFromCatalog(catalog)
}

export function findStylesForSku(catalog: DesignBillingStyle[], sku: string): string[] {
  const q = skuKey(sku)
  const styles: string[] = []
  const seen = new Set<string>()
  for (const s of catalog) {
    if (!s.skus.some((sk) => skuKey(sk.sku) === q)) continue
    const code = s.style_code.trim()
    const k = code.toUpperCase()
    if (seen.has(k)) continue
    seen.add(k)
    styles.push(code)
  }
  return styles
}

export function findStyleForSku(catalog: DesignBillingStyle[], sku: string): string | null {
  const unique = uniqueSkusFromCatalog(catalog)
  const hit = unique.find((x) => skuKey(x.sku) === skuKey(sku))
  if (hit) return hit.style_code
  const styles = findStylesForSku(catalog, sku)
  return styles[0] ?? null
}

export function findSkuEntry(catalog: DesignBillingStyle[], sku: string): FlatBillingSku | null {
  return uniqueSkusFromCatalog(catalog).find((x) => skuKey(x.sku) === skuKey(sku)) ?? null
}

export function productNamesForSku(catalog: DesignBillingStyle[], sku: string): DesignBillingProduct[] {
  const entry = findSkuEntry(catalog, sku)
  if (entry?.product_names?.length) return entry.product_names
  const out: DesignBillingProduct[] = []
  const seen = new Set<string>()
  for (const s of catalog) {
    for (const sk of s.skus) {
      if (skuKey(sk.sku) !== skuKey(sku)) continue
      for (const p of sk.product_names || []) {
        const k = p.name.trim().toUpperCase()
        if (!k || seen.has(k)) continue
        seen.add(k)
        out.push(p)
      }
      if (sk.product_name) {
        const k = sk.product_name.trim().toUpperCase()
        if (k && !seen.has(k)) {
          seen.add(k)
          out.push({ name: sk.product_name, image_url: sk.image_url })
        }
      }
    }
  }
  return out
}

export function filterStylesForCategory(
  catalog: DesignBillingStyle[],
  query: string,
): DesignBillingStyle[] {
  const q = query.trim().toUpperCase()
  if (!q) return catalog
  return catalog.filter((s) => s.style_code.toUpperCase().includes(q))
}

export function filterSkusForStyle(
  catalog: DesignBillingStyle[],
  styleCode: string,
  query: string,
): string[] {
  const unique = uniqueSkusFromCatalog(catalog)
  const style = styleCode.trim().toUpperCase()
  const scoped = style
    ? unique.filter((x) => x.style_code.toUpperCase() === style)
    : unique
  const source = scoped.length ? scoped : unique
  const q = query.trim().toUpperCase()
  const skus = source.map((s) => s.sku)
  if (!q) return skus
  return skus.filter((sku) => sku.toUpperCase().includes(q))
}

export function uniqueSkuNames(skus: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of skus) {
    const k = skuKey(raw)
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(raw.trim())
  }
  return out
}

export function isGiftManualLine(line: ErpBillLine): boolean {
  if (shouldUseWeightSilverNotMrp(line)) return false
  return line.manualCategory === 'gift' || !!line.mrpMode
}

export const OLD_EXCHANGE_FIELD_ORDER: ManualBillGridField[] = [
  'name',
  'weightGm',
  'oldDustStoneGm',
  'gross_weight',
  'oldExchangePct',
  'ratePerGram',
]

export function entryFieldOrderForLine(line: ErpBillLine): ManualBillGridField[] {
  if (line.manualCategory === 'old') return OLD_EXCHANGE_FIELD_ORDER
  if (isShippingChargeLine(line)) return SHIPPING_ENTRY_FIELD_ORDER
  return isGiftManualLine(line) ? GIFT_ENTRY_FIELD_ORDER : MANUAL_ENTRY_FIELD_ORDER
}

/** Stacked A/S/B editor — weight + charge bands (after header fields). */
export const STACKED_MANUAL_TAIL_ORDER: ManualBillGridField[] = [
  'weightGm',
  'gross_weight',
  'bags',
  'bag_wt',
  'metal_slab_pct',
  'purity',
  'wastage_pct',
  'ratePerGram',
  'mc_rate',
  'mc_rate_slab_r',
  'mc_type',
  'qty',
  'box_charges',
  'stone_charges',
  'metal_type',
  'fixed_price',
  'fixed_price_r',
]

export function stackedManualFieldOrder(line: ErpBillLine): ManualBillGridField[] {
  if (line.manualCategory === 'old') return OLD_EXCHANGE_FIELD_ORDER
  if (isShippingChargeLine(line)) return SHIPPING_ENTRY_FIELD_ORDER
  if (isGiftManualLine(line)) {
    return GIFT_ENTRY_FIELD_ORDER as ManualBillGridField[]
  }
  const head = MANUAL_ENTRY_FIELD_ORDER.filter(
    (k) => !STACKED_MANUAL_TAIL_ORDER.includes(k),
  ) as ManualBillGridField[]
  return [...head, ...STACKED_MANUAL_TAIL_ORDER]
}

export function isStackedManualFieldVisible(
  field: ManualBillGridField,
  line: ErpBillLine,
  rateSlab: ErpRateSlab = 'R',
): boolean {
  if (isShippingChargeLine(line)) {
    return field === 'fixed_price' || field === 'qty'
  }
  if (!isManualGridFieldVisible(field, line, rateSlab)) return false
  if (field === 'size') return (line.designSizeOptions?.length ?? 0) > 0
  if (field === 'stone_charges') return lineHasFinishPicker(line)
  if (isGiftManualLine(line) && field === 'box_charges') {
    return (line.designBoxOptions?.length ?? 0) >= 2
  }
  return true
}

export function nextStackedManualEntryField(
  current: ManualBillGridField,
  line: ErpBillLine,
  rateSlab: ErpRateSlab = 'R',
): ManualBillGridField | null {
  const order = stackedManualFieldOrder(line)
  const idx = order.indexOf(current)
  if (idx < 0) return null
  for (let i = idx + 1; i < order.length; i += 1) {
    const key = order[i]!
    if (isStackedManualFieldVisible(key, line, rateSlab)) return key
  }
  return null
}

export function nextManualEntryField(
  current: ManualBillGridField,
  line?: ErpBillLine,
  rateSlab: ErpRateSlab = 'R',
): ManualBillGridField | null {
  const order = line ? entryFieldOrderForLine(line) : MANUAL_ENTRY_FIELD_ORDER
  if (line) return nextVisibleManualEntryField(current, line, order, rateSlab)
  const idx = order.indexOf(current)
  if (idx < 0 || idx >= order.length - 1) return null
  return order[idx + 1] ?? null
}

export function firstManualEntryField(line: ErpBillLine): ManualBillGridField {
  return entryFieldOrderForLine(line)[0] ?? 'sku'
}
