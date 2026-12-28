'use client'

import type { DesignCatalogProduct } from '@/lib/erp-catalog-product'

export { useErpErrorFlash, useErpFlash, useFlashNotice } from '@/hooks/useFlashNotice'

export const erpInputCls =
  'min-h-[44px] w-full rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 text-sm text-[var(--color-jewelry-black,#1a1814)] outline-none focus:border-[var(--kc-accent,#c41e3a)]/50'

export const erpBtnPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--kc-accent,#c41e3a)] px-4 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-60'

export const erpBtnGhost =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-4 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]'

export const erpCardCls =
  'rounded-2xl border border-[var(--color-slate-700,#e8e4df)] bg-white p-4 shadow-sm'

/** Selected list row — forced dark text for KC light / inverted slate themes */
export const erpListItemSelected =
  'bg-emerald-100 font-semibold !text-[#1a1814] ring-1 ring-emerald-300/80'
export const erpListItemSelectedAlt =
  'bg-amber-100 font-semibold !text-[#1a1814] ring-1 ring-amber-300/80'
export const erpOptionSelected =
  'border-emerald-600 bg-emerald-50 font-semibold !text-[#1a1814] ring-1 ring-emerald-300/60'
export const erpMonoUrl =
  'break-all rounded-lg border border-emerald-200 bg-white px-2 py-1.5 font-mono text-[11px] font-semibold text-[#0f5132]'

export type ErpProductHit = {
  id?: number
  barcode?: string | null
  sku?: string | null
  style_code?: string | null
  name?: string | null
  product_name?: string | null
  size?: string | null
  image_url?: string | null
  net_weight?: number | null
  gross_weight?: number | null
  bag_wt?: number | null
  bags?: string | null
  purity?: number | null
  wastage_pct?: number | null
  metal_type?: string | null
  mc_rate?: number | null
  mc_type?: string | null
  mc_rate_slab_r?: number | null
  mc_rate_slab_r1?: number | null
  mc_rate_slab_w?: number | null
  mc_rate_slab_f?: number | null
  metal_slab_r_pct?: number | null
  metal_slab_r1_pct?: number | null
  metal_slab_w_pct?: number | null
  metal_slab_f_pct?: number | null
  floor_id?: string | null
  box_id?: string | null
  floor_name?: string | null
  box_code?: string | null
  pcs?: number | null
  box_charges?: number | null
  stone_charges?: number | null
  stone_wt?: number | null
  item_code?: string | null
  attr_color?: string | null
  attr_stone?: string | null
  fixed_price?: number | null
}

export type ErpStockPiece = {
  id: number
  batch_id?: string | null
  /** Excel upload batch this piece came from (if any). */
  import_batch_id?: string | null
  barcode: string
  sku?: string | null
  style_code?: string | null
  product_name?: string | null
  size?: string | null
  avg_weight?: number | null
  purity?: number | null
  wastage_pct?: number | null
  mc_rate?: number | null
  mc_type?: string | null
  mc_rate_slab_r?: number | null
  mc_rate_slab_r1?: number | null
  mc_rate_slab_w?: number | null
  mc_rate_slab_f?: number | null
  metal_slab_r_pct?: number | null
  metal_slab_r1_pct?: number | null
  metal_slab_w_pct?: number | null
  metal_slab_f_pct?: number | null
  floor_id?: string | null
  box_id?: string | null
  floor_name?: string | null
  box_code?: string | null
  pcs?: number
  box_charges?: number | null
  stone_charges?: number | null
  stone_wt?: number | null
  metal_type?: string | null
  item_code?: string | null
  image_url?: string | null
  attr_color?: string | null
  attr_stone?: string | null
  fixed_price?: number | null
  gross_weight?: number | null
  chain_wt_only?: number | null
  pendant_wt_only?: number | null
  earring_wt_only?: number | null
  bags?: string | null
  bag_wt?: number | null
  status: string
  sold_bill_id?: number | null
  /** Server-side reserved (lane) — shown as in stock but not editable. */
  locked?: boolean
  rfid_tag?: string | null
}

export type ErpOrderLineStatus = 'in_shop' | 'on_hold' | 'with_karigar' | 'returned' | 'completed'

export type ErpOrderMedia = {
  imageUrls: string[]
  voiceNoteUrl?: string | null
}

export type ErpBillLine = {
  name: string
  code?: string
  barcode?: string
  sku?: string
  style_code?: string
  size?: string | null
  qty: number
  /** PCS printed on the physical tag (one stock row). Estimates show this; ₹ math uses `qty`. */
  tag_pcs?: number | null
  unitInr?: number | null
  lineTotalInr?: number | null
  weightGm?: number | null
  /** True net weight before slab metal % adjustment. */
  originalWeightGm?: number | null
  purity?: number | null
  wastage_pct?: number | null
  ratePerGram?: number | null
  /** When true, Rate column stays empty (rate unfix). */
  rateLocked?: boolean
  mc_rate?: number | null
  /** Cashier typed MC — do not overwrite from customer slab / design master. */
  mcUserLocked?: boolean
  /** List/catalog MC rate before slab overlay (stock mc_rate); used for print/display. */
  mc_rate_catalog?: number | null
  mc_type?: string | null
  mc_rate_slab_r?: number | null
  mc_rate_slab_r1?: number | null
  mc_rate_slab_w?: number | null
  mc_rate_slab_f?: number | null
  metal_slab_r_pct?: number | null
  metal_slab_r1_pct?: number | null
  metal_slab_w_pct?: number | null
  metal_slab_f_pct?: number | null
  box_charges?: number | null
  stone_charges?: number | null
  stone_wt?: number | null
  gross_weight?: number | null
  bag_wt?: number | null
  bags?: string | null
  metal_type?: string | null
  item_code?: string | null
  imageUrl?: string | null
  fixed_price?: number | null
  /** Gift/MRP — discounted per-piece rate (falls back to slab fixed_price). */
  fixed_price_r?: number | null
  stock_piece_id?: number | null
  /** Slab R gold — show computed MC (₹) instead of per-g MC rate in grid. */
  displayMcInr?: number | null
  /** Slab R gold — hide wastage % in customer-facing grid. */
  displayWastagePct?: number | null
  /** Slab R gold — MC before catalog MC discount (₹). */
  displayMcBeforeDiscount?: number | null
  /** Slab R gold — catalog MC discount % applied. */
  displayMcDiscountPct?: number | null
  /** Effective ₹/pc or ₹/gm after catalogue MC/PC disc (grid + PDF). */
  displayMcRatePerUnit?: number | null
  availability?: string | null
  /** Invoice line label e.g. SILVER JEWELLERY */
  invoice_item_name?: string | null
  /** Marlecha grouped row — weightGm/gross_weight already sum all pieces (do not × qty). */
  invoiceWeightIsAggregate?: boolean
  /** Marlecha grouped row — portion of lineTotalInr from GST-exempt shipping (excluded from 3% GST). */
  invoiceMergedShippingInr?: number
  /** HSN code for tax invoice */
  hsn_code?: string | null
  /** Alias stored on some bill types (e.g. metal issue SIV). */
  hsn?: string | null
  /** Manual billing row (A/S/B/G shortcut — no barcode) */
  manualEntry?: boolean
  /** True while A/S/B/G stacked editor is open; collapses to the normal table row when done */
  manualEntryOpen?: boolean
  manualCategory?:
    | 'articles'
    | 'jewellery'
    | 'gold_jewellery'
    | 'gold_articles'
    | 'bullion'
    | 'gift'
    | 'old'
    | 'shipping'
  /** Old silver exchange — dust/stone deduction (g). */
  oldDustStoneGm?: number | null
  /** Old silver exchange — payout % of gross weight (e.g. 92). */
  oldExchangePct?: number | null
  /** Set when this line is copied into a sales return / debit adjustment */
  source_bill_id?: number | null
  source_bill_number?: string | null
  source_line_key?: string | null
  /** MRP / piece-rate line (no weight in kgs on invoice) */
  mrpMode?: boolean
  /** Size variants from design master (gift SKUs) */
  designSizeOptions?: { size_label: string; fixed_price_mrp: number | null }[]
  /** Catalogue product names under this SKU (Ganesh, Murugan, …) */
  designProductOptions?: { name: string; image_url?: string | null }[]
  /** Full catalogue product rows for smart autofill after product pick */
  designProductCatalog?: DesignCatalogProduct[]
  /** Per-product box packaging choices (With box / Without box) */
  designBoxOptions?: { label: string; box_charges: number; fixed_price?: number | null }[]
  /** Per-product finish choices (GP / Standard) — shown in Stone column */
  designFinishOptions?: { label: string; stone_charges: number; fixed_price?: number | null }[]
  /** Selected packaging label (With box / Without box) when designBoxOptions exist */
  packaging_label?: string | null
  /** Selected finish label (GP / Standard) when designFinishOptions exist */
  finish_label?: string | null
  /** MRP before slab discount (display only) */
  mrpListPrice?: number | null
  /** Per-line karigar tracking (orders only) */
  lineKey?: string
  lineStatus?: ErpOrderLineStatus
  karigarId?: number | null
  karigarName?: string | null
  workDescription?: string | null
  imageUrls?: string[]
  voiceNoteUrl?: string | null
}

export type ErpBill = {
  id: number
  bill_number: string
  bill_type: string
  customer_id?: number | null
  customer_name?: string | null
  total_inr: number
  gst_enabled?: boolean
  status: string
  bill_date?: string | null
  notes?: string | null
  lines?: ErpBillLine[]
  order_media?: ErpOrderMedia | null
  session?: import('@/lib/erp-bill-session').ErpBillSession | null
  compliance?: {
    einvoice?: {
      irn?: string | null
      ack_no?: string | null
      ack_date?: string | null
      signed_qr?: string | null
      status?: string
      sandbox?: boolean
      response?: unknown
    }
    eway?: { ewb_no?: string | null; status?: string; sandbox?: boolean; pdf_url?: string | null }
  } | null
  created_at?: string | null
  updated_at?: string | null
  shadow?: boolean
  lane?: 'hitesh' | 'jainav' | string
}

export type ErpCustomer = {
  id: number
  name: string
  mobile?: string | null
  email?: string | null
  gstin?: string | null
  pan?: string | null
  address?: string | null
  state?: string | null
  birthdate?: string | null
  anniversary_date?: string | null
  notes?: string | null
  /** Assigned making-charge slab: R / W / F */
  rate_slab?: string | null
  has_shipping_address?: boolean
  shipping_address?: string | null
}

export type ErpRateSlabCode = 'R' | 'R1' | 'W' | 'F' | 'Q'

export function normalizeErpCustomerSlab(raw?: string | null): ErpRateSlabCode {
  const s = String(raw || '').trim().toUpperCase().replace(/^SLAB\s*/, '')
  if (s === 'Q' || s === 'RQUOTE' || s === 'RQ') return 'Q'
  if (s === 'R1') return 'R1'
  if (s === 'W' || s === 'WHOLESALE') return 'W'
  if (s === 'F') return 'F'
  return 'R'
}

export type ErpKarigar = {
  id: number
  name: string
  mobile?: string | null
  specialty?: string | null
  address?: string | null
  notes?: string | null
  is_active: boolean
  created_at?: string | null
  updated_at?: string | null
}

export type ErpOrderJobHistoryEvent = {
  at: string
  action: string
  karigar_id?: number | null
  karigar_name?: string | null
  notes?: string | null
  line_key?: string | null
  line_name?: string | null
}

export type ErpOrderJobStatus = 'in_shop' | 'with_karigar' | 'returned' | 'completed' | 'cancelled'

export type ErpOrderJob = {
  id: number
  bill_id: number
  current_karigar_id?: number | null
  current_karigar_name?: string | null
  status: ErpOrderJobStatus
  work_description?: string | null
  due_date?: string | null
  history: ErpOrderJobHistoryEvent[]
  bill_number?: string | null
  customer_name?: string | null
  total_inr?: number | null
  bill_status?: string | null
  bill_date?: string | null
  notes?: string | null
  lines?: ErpBillLine[]
  order_media?: ErpOrderMedia | null
  created_at?: string | null
  updated_at?: string | null
}

export type ErpLedgerEntry = {
  id: number
  entry_date: string
  entry_type: string
  amount_inr: number
  customer_id?: number | null
  customer_name?: string | null
  bill_id?: number | null
  bill_number?: string | null
  payment_mode: string
  reference_no?: string | null
  bank_name?: string | null
  counterparty_name?: string | null
  narration?: string | null
  is_suspense: boolean
  resolved_at?: string | null
  import_batch_id?: number | null
  ledger_scope?: 'official' | 'lane'
  pv_id?: number | null
  pv_number?: string | null
  employee_id?: number | null
  weight_kg?: number | null
  metal_gm?: number | null
  jewellery_metal?: 'gold' | 'silver' | string | null
  created_at?: string | null
  updated_at?: string | null
}

export type ErpStockItem = {
  id: number
  product_barcode?: string | null
  product_sku?: string | null
  product_name?: string | null
  reorder_level: number
  current_qty: number
  below_rol?: boolean
}

export function erpErr(e: unknown): string {
  const err = e as {
    response?: { data?: { error?: string }; status?: number }
    code?: string
    message?: string
  }
  if (err?.response?.data?.error) return String(err.response.data.error)
  if (err?.code === 'ECONNABORTED' || /timeout/i.test(String(err?.message || ''))) {
    return 'Upload timed out. Pick one customer on Customer slabs first, or split the Excel into smaller files.'
  }
  if (err?.code === 'ERR_NETWORK' || /^network error$/i.test(String(err?.message || ''))) {
    return 'Could not reach the server while saving slabs. Wait a moment and upload again — the file is imported in smaller batches now.'
  }
  if (err?.response?.status === 413) {
    return 'File too large for the server. Try one customer at a time or fewer rows per sheet.'
  }
  if (err?.message && !/^request failed with status code/i.test(err.message)) {
    return err.message
  }
  return 'Something went wrong'
}
