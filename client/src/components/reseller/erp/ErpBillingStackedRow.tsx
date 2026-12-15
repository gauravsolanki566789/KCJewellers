'use client'

import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
import { ErpBillingSuggestField } from '@/components/reseller/erp/ErpBillingSuggestField'
import { styleOptionsForCatalog } from '@/components/reseller/erp/ErpBillingStyleSkuCell'
import {
  filterSkusForStyle,
  findStyleForSku,
  isGiftManualLine,
  uniqueSkusFromCatalog,
  type DesignBillingStyle,
} from '@/lib/erp-billing-shortcuts'
import { shouldUseWeightSilverNotMrp } from '@/lib/erp-billing-pricing'
import { findDesignOptionLabel, lineHasFinishPicker } from '@/lib/erp-catalog-product'
import { ERP_MC_TYPE_OPTIONS, normalizeMcTypeInput } from '@/lib/erp-mc-type-field'
import { giftMrpSlabPrice } from '@/lib/erp-gift-mrp-pricing'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'
import { billingShowsMcSlabRColumn, isManualGridFieldVisible } from '@/lib/erp-metal-slab-field'
import type { ResellerSlabSettings } from '@/lib/catalog-slab-pricing'
import { formatErpInr } from '@/lib/reseller-erp-modules'
import type { GstInvoiceItem } from '@/components/reseller/erp/ErpGstInvoiceItemsPanel'
import { X } from 'lucide-react'
import { useErpSlabSettings } from '@/hooks/useErpSlabSettings'
import { isSlabRelatedFieldKey, shopShowsMcSlabFieldKey, slabRelatedFieldLabel } from '@/lib/erp-slab-settings'

const WEIGHT_BAND: { key: keyof ErpBillLine | 'metal_slab_pct'; label: string }[] = [
  { key: 'weightGm', label: 'NETWT' },
  { key: 'gross_weight', label: 'GROSS' },
  { key: 'bags', label: 'BAGS' },
  { key: 'bag_wt', label: 'BAGWT' },
  { key: 'metal_slab_pct', label: 'METAL%' },
  { key: 'purity', label: 'PURITY' },
  { key: 'wastage_pct', label: 'WAST%' },
  { key: 'ratePerGram', label: 'RATE' },
]

const CHARGE_BAND: { key: keyof ErpBillLine | 'metal_slab_pct'; label: string }[] = [
  { key: 'mc_rate', label: 'MC' },
  { key: 'mc_rate_slab_r', label: 'MC R' },
  { key: 'mc_type', label: 'MCTYPE' },
  { key: 'qty', label: 'PCS' },
  { key: 'box_charges', label: 'BOX' },
  { key: 'stone_charges', label: 'FINISH' },
  { key: 'metal_type', label: 'METAL' },
  { key: 'fixed_price', label: 'FIXED' },
  { key: 'fixed_price_r', label: 'FIXED R' },
]

const NUMERIC_KEYS = new Set<keyof ErpBillLine | 'metal_slab_pct'>([
  'weightGm',
  'gross_weight',
  'bag_wt',
  'bags',
  'metal_slab_pct',
  'purity',
  'wastage_pct',
  'ratePerGram',
  'mc_rate',
  'mc_rate_slab_r',
  'mc_rate_slab_w',
  'mc_rate_slab_f',
  'qty',
  'box_charges',
  'stone_charges',
  'fixed_price',
  'fixed_price_r',
  'oldDustStoneGm',
  'oldExchangePct',
])

type Props = {
  line: ErpBillLine
  idx: number
  lineKey: string
  catalog: DesignBillingStyle[]
  highlight?: boolean
  manualFocus: { lineKey: string; field: keyof ErpBillLine | 'metal_slab_pct' } | null
  cellValue: (key: keyof ErpBillLine | 'metal_slab_pct') => string
  inputRef: (
    field: keyof ErpBillLine | 'metal_slab_pct',
    el: HTMLInputElement | HTMLSelectElement | null,
  ) => void
  onSkuChange: (v: string) => void
  onStyleChange: (v: string) => void
  onSkuCommit: (sku: string, style: string) => void
  onStyleCommit: (style: string) => void
  onProductChange: (name: string) => void
  onProductCommit: (name: string, imageUrl?: string | null) => void
  onSizeChange: (label: string) => void
  onSizeCommit: (label: string) => void
  onNumericChange: (field: keyof ErpBillLine | 'metal_slab_pct', raw: string) => void
  onNumericBlur: (field: keyof ErpBillLine | 'metal_slab_pct') => void
  onAdvance: (field: keyof ErpBillLine | 'metal_slab_pct') => void
  onPatch: (patch: Partial<ErpBillLine>) => void
  onDelete: () => void
  rowRef: (el: HTMLTableRowElement | null) => void
  rateSlab: ErpRateSlab
  slabSettings: ResellerSlabSettings
  gstInvoiceItems?: GstInvoiceItem[]
  tableColSpan?: number
}

export function ErpBillingStackedRow({
  line,
  idx,
  lineKey,
  catalog,
  highlight,
  manualFocus,
  cellValue,
  inputRef,
  onSkuChange,
  onStyleChange,
  onSkuCommit,
  onStyleCommit,
  onProductChange,
  onProductCommit,
  onSizeChange,
  onSizeCommit,
  onNumericChange,
  onNumericBlur,
  onAdvance,
  onPatch,
  onDelete,
  rowRef,
  rateSlab,
  slabSettings,
  gstInvoiceItems = [],
  tableColSpan = 26,
}: Props) {
  const { settings: shopSlabSettings } = useErpSlabSettings()
  const bandLabel = (key: string, fallback: string) =>
    isSlabRelatedFieldKey(key) ? slabRelatedFieldLabel(key, shopSlabSettings.labels) : fallback
  const oldExchange = line.manualCategory === 'old'
  const shipping = line.manualCategory === 'shipping'
  const gift = isGiftManualLine(line)
  const giftManual = line.manualCategory === 'gift'
  const skuValue = String(line.sku || '')
  const styleValue = String(line.style_code || '')
  const skuOptions = uniqueSkusFromCatalog(catalog).map((x) => x.sku)
  const styleOptions = styleOptionsForCatalog(catalog, styleValue)
  const productOptions = (line.designProductOptions || []).map((p) => p.name)
  const sizeOptions = (line.designSizeOptions || []).map((s) => s.size_label)
  const focused = (field: keyof ErpBillLine | 'metal_slab_pct') =>
    manualFocus?.lineKey === lineKey && manualFocus.field === field

  const bandInput = (field: keyof ErpBillLine | 'metal_slab_pct', readOnly = false) => {
    const numeric = NUMERIC_KEYS.has(field)
    return (
      <input
        ref={(el) => inputRef(field, el)}
        autoFocus={focused(field)}
        type="text"
        inputMode={numeric ? 'decimal' : 'text'}
        readOnly={readOnly}
        className="w-full min-w-0 rounded-full border border-emerald-300 bg-white px-2 py-1.5 text-xs tabular-nums text-[var(--color-jewelry-black,#1a1814)] outline-none focus:border-[var(--kc-accent,#c41e3a)]/50"
        value={cellValue(field)}
        onChange={(e) => {
          if (readOnly) return
          onNumericChange(field, e.target.value)
        }}
        onBlur={() => {
          if (readOnly) return
          onNumericBlur(field)
        }}
        onFocus={(e) => {
          e.currentTarget.select()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
            e.preventDefault()
            onAdvance(field)
          }
        }}
      />
    )
  }

  return (
    <tr
      ref={rowRef}
      className={`border-b border-[var(--color-slate-700,#e8e4df)]/50 ${
        highlight ? 'bg-amber-100 ring-2 ring-amber-400 ring-inset' : 'bg-emerald-50/40'
      }`}
    >
      <td className="align-top px-2 py-3 text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
        {idx + 1}
      </td>
      <td colSpan={tableColSpan} className="px-2 py-2">
        <div className="space-y-2">
          {oldExchange ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wide text-emerald-900">
                  Old silver exchange (O)
                </p>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-bold tabular-nums text-rose-800">
                    {formatErpInr(line.lineTotalInr ?? 0)}
                  </p>
                  <button type="button" className="text-rose-500" onClick={onDelete}>
                    <X className="size-4" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--kc-accent,#8b1e2d)]">
                  Description
                  <ErpBillingSuggestField
                    value={String(line.name || '')}
                    placeholder="Old item…"
                    options={[]}
                    autoFocus={focused('name')}
                    blurOnCommit={false}
                    inputRef={(el) => inputRef('name', el)}
                    onChange={onProductChange}
                    onAfterTab={() => onAdvance('name')}
                    onCommit={(name) => {
                      onProductChange(name)
                      onAdvance('name')
                    }}
                  />
                </label>
                <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--kc-accent,#8b1e2d)]">
                  Invoice item
                  <select
                    ref={(el) => inputRef('invoice_item_name', el)}
                    className="mt-0.5 w-full rounded-xl border border-emerald-300 bg-white px-2 py-1.5 text-xs text-[var(--color-jewelry-black,#1a1814)]"
                    value={String(line.invoice_item_name || '')}
                    onChange={(e) => {
                      const hit = gstInvoiceItems.find((it) => it.name === e.target.value)
                      onPatch({
                        invoice_item_name: e.target.value,
                        hsn_code: hit?.hsn ?? line.hsn_code,
                      })
                    }}
                  >
                    <option value="">Select…</option>
                    {gstInvoiceItems.map((it) => (
                      <option key={it.id} value={it.name}>
                        {it.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                  Weight (g)
                  {bandInput('weightGm')}
                </label>
                <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                  Dust / stone (g)
                  {bandInput('oldDustStoneGm')}
                </label>
                <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                  Gross wt (g)
                  {bandInput('gross_weight', true)}
                </label>
                <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                  Old %
                  {bandInput('oldExchangePct')}
                </label>
                <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                  Old rate / g
                  {bandInput('ratePerGram')}
                </label>
              </div>
              <p className="text-[10px] text-[var(--color-jewelry-black,#1a1814)]/55">
                Rate default: today silver − slab R offset − 3% old-metal. Edit rate to override. Credit
                subtracts from bill total.
              </p>
            </>
          ) : shipping ? (
            <>
              <div className="flex flex-wrap items-end gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3">
                <p className="w-full text-xs font-semibold text-[var(--color-jewelry-black,#1a1814)]">
                  Gift items
                </p>
                <label className="min-w-[7rem] flex-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                  Fixed (₹)
                  {bandInput('fixed_price')}
                </label>
                <label className="min-w-[4rem] text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                  PCS
                  {bandInput('qty')}
                </label>
              </div>
            </>
          ) : (
          <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--kc-accent,#8b1e2d)]">
              SKU
              <ErpBillingSuggestField
                value={skuValue}
                placeholder="SKU…"
                options={skuOptions.length ? skuOptions : filterSkusForStyle(catalog, styleValue, skuValue)}
                autoFocus={focused('sku')}
                blurOnCommit={false}
                inputRef={(el) => inputRef('sku', el)}
                onChange={onSkuChange}
                onAfterTab={() => onAdvance('sku')}
                onCommit={(v) => {
                  const style = findStyleForSku(catalog, v) || styleValue
                  onSkuCommit(v, style)
                }}
              />
            </label>
            <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--kc-accent,#8b1e2d)]">
              Style
              <ErpBillingSuggestField
                value={styleValue}
                placeholder="Style…"
                options={styleOptions}
                autoFocus={focused('style_code')}
                blurOnCommit={false}
                inputRef={(el) => inputRef('style_code', el)}
                onChange={onStyleChange}
                onAfterTab={() => onAdvance('style_code')}
                onCommit={onStyleCommit}
              />
            </label>
            <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--kc-accent,#8b1e2d)]">
              Product
              <ErpBillingSuggestField
                value={String(line.name || '')}
                placeholder="Product…"
                options={productOptions}
                autoFocus={focused('name')}
                blurOnCommit={false}
                inputRef={(el) => inputRef('name', el)}
                onChange={onProductChange}
                onAfterTab={() => onAdvance('name')}
                onCommit={(name) => {
                  const hit = (line.designProductOptions || []).find(
                    (p) => p.name.trim().toUpperCase() === name.trim().toUpperCase(),
                  )
                  onProductCommit(name, hit?.image_url)
                }}
              />
            </label>
            <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--kc-accent,#8b1e2d)]">
              Inv.item
              <input
                ref={(el) => inputRef('invoice_item_name', el)}
                tabIndex={-1}
                className="mt-0.5 w-full rounded-xl border border-emerald-300 bg-white px-2 py-1.5 text-xs text-[var(--color-jewelry-black,#1a1814)]"
                value={String(line.invoice_item_name || '')}
                readOnly
              />
            </label>
            <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--kc-accent,#8b1e2d)]">
              HSN
              <input
                tabIndex={-1}
                className="mt-0.5 w-full rounded-xl border border-emerald-300 bg-white px-2 py-1.5 text-xs text-[var(--color-jewelry-black,#1a1814)]"
                value={String(line.hsn_code || '')}
                readOnly
              />
            </label>
            {sizeOptions.length > 0 ? (
              <label className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--kc-accent,#8b1e2d)]">
                Size
                <ErpBillingSuggestField
                  value={String(line.size || '')}
                  placeholder="Size…"
                  options={sizeOptions}
                  autoFocus={focused('size')}
                  blurOnCommit={false}
                  inputRef={(el) => inputRef('size', el)}
                  onChange={onSizeChange}
                  onAfterTab={() => onAdvance('size')}
                  onCommit={onSizeCommit}
                />
              </label>
            ) : null}
            <div className="flex items-end justify-end gap-2 sm:col-span-2">
              <p className="text-sm font-bold tabular-nums text-emerald-700">
                {formatErpInr(line.lineTotalInr ?? 0)}
              </p>
              <button type="button" className="text-rose-500" onClick={onDelete}>
                <X className="size-4" />
              </button>
            </div>
          </div>

          <>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                {WEIGHT_BAND.filter((f) =>
                  isManualGridFieldVisible(f.key, line, rateSlab, shopSlabSettings),
                ).map((f) => (
                  <label
                    key={f.key}
                    className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-emerald-800"
                  >
                    {bandLabel(String(f.key), f.label)}
                    {bandInput(f.key)}
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                {CHARGE_BAND.filter((f) => {
                  if (!isManualGridFieldVisible(f.key, line, rateSlab, shopSlabSettings)) return false
                  if (f.key === 'stone_charges') return lineHasFinishPicker(line)
                  if (f.key === 'box_charges') return (line.designBoxOptions?.length ?? 0) >= 2
                  if (f.key === 'fixed_price_r') {
                    if (rateSlab === 'W' || rateSlab === 'F') return false
                    return gift || !!line.mrpMode
                  }
                  if (
                    f.key === 'mc_rate_slab_r' ||
                    f.key === 'mc_rate_slab_r1' ||
                    f.key === 'mc_rate_slab_w' ||
                    f.key === 'mc_rate_slab_f'
                  ) {
                    if (!shopShowsMcSlabFieldKey(f.key, shopSlabSettings)) return false
                    if (f.key === 'mc_rate_slab_r') return billingShowsMcSlabRColumn(rateSlab)
                    if (f.key === 'mc_rate_slab_r1') return rateSlab === 'R1' || rateSlab === 'W' || rateSlab === 'F'
                    if (f.key === 'mc_rate_slab_w') return rateSlab === 'W'
                    if (f.key === 'mc_rate_slab_f') return rateSlab === 'F'
                    return false
                  }
                  if (
                    giftManual &&
                    !shouldUseWeightSilverNotMrp(line) &&
                    (f.key === 'metal_type' || f.key === 'ratePerGram')
                  ) {
                    return false
                  }
                  return true
                }).map((f) => (
                  <label
                    key={f.key}
                    className="min-w-0 text-[10px] font-semibold uppercase tracking-wide text-emerald-800"
                  >
                    {bandLabel(String(f.key), f.label)}
                    {f.key === 'metal_type' ? (
                      bandInput('metal_type')
                    ) : f.key === 'box_charges' && (line.designBoxOptions?.length ?? 0) >= 2 ? (
                      <ErpBillingSuggestField
                        value={line.packaging_label || ''}
                        placeholder="Box…"
                        options={line.designBoxOptions!.map((o) => o.label)}
                        preserveCase
                        blurOnCommit={false}
                        autoFocus={focused('box_charges')}
                        inputRef={(el) => inputRef('box_charges', el)}
                        onChange={(v) => {
                          if (!v.trim()) {
                            onPatch({ packaging_label: null, box_charges: 0 })
                            return
                          }
                          onPatch({ packaging_label: v })
                        }}
                        onCommit={(label) => {
                          if (!label.trim()) {
                            onPatch({ packaging_label: null, box_charges: 0 })
                            return
                          }
                          const hit = findDesignOptionLabel(line.designBoxOptions, label)
                          const wt = Number(line.weightGm ?? line.originalWeightGm ?? 0) || 0
                          const patch: Partial<ErpBillLine> = {
                            packaging_label: hit?.label ?? label,
                            box_charges: hit?.box_charges ?? 0,
                          }
                          if ((line.mrpMode || wt <= 0) && hit?.fixed_price != null) {
                            const list = hit.fixed_price
                            const slabPrice = giftMrpSlabPrice(list, rateSlab, slabSettings)
                            patch.fixed_price = slabPrice
                            patch.unitInr = slabPrice
                            patch.mrpListPrice = list
                          }
                          onPatch(patch)
                          onAdvance('box_charges')
                        }}
                      />
                    ) : f.key === 'mc_type' && !gift ? (
                      <select
                        ref={(el) => inputRef('mc_type', el)}
                        autoFocus={focused('mc_type')}
                        className="w-full min-w-0 rounded-full border border-emerald-300 bg-white px-2 py-1.5 text-xs text-[var(--color-jewelry-black,#1a1814)] outline-none focus:border-[var(--kc-accent,#c41e3a)]/50"
                        value={normalizeMcTypeInput(line.mc_type) ?? ''}
                        onChange={(e) => {
                          onPatch({ mc_type: normalizeMcTypeInput(e.target.value) })
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                            e.preventDefault()
                            onAdvance('mc_type')
                          }
                        }}
                      >
                        <option value="">MC type…</option>
                        {ERP_MC_TYPE_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : f.key === 'stone_charges' && lineHasFinishPicker(line) ? (
                      <ErpBillingSuggestField
                        value={line.finish_label || ''}
                        placeholder="Finish…"
                        options={line.designFinishOptions!.map((o) => o.label)}
                        preserveCase
                        blurOnCommit={false}
                        autoFocus={focused('stone_charges')}
                        inputRef={(el) => inputRef('stone_charges', el)}
                        onChange={(v) => {
                          if (!v.trim()) {
                            onPatch({
                              finish_label: null,
                              stone_charges: 0,
                              fixed_price: null,
                              unitInr: null,
                              mrpListPrice: null,
                            })
                            return
                          }
                          onPatch({ finish_label: v })
                        }}
                        onCommit={(label) => {
                          if (!label.trim()) {
                            onPatch({
                              finish_label: null,
                              stone_charges: 0,
                              fixed_price: null,
                              unitInr: null,
                              mrpListPrice: null,
                            })
                            return
                          }
                          const hit = findDesignOptionLabel(line.designFinishOptions, label)
                          const list = Number(hit?.fixed_price ?? 0)
                          const slabPrice =
                            list > 0 ? giftMrpSlabPrice(list, rateSlab, slabSettings) : null
                          onPatch({
                            finish_label: hit?.label ?? label,
                            stone_charges: hit?.stone_charges ?? 0,
                            fixed_price: slabPrice,
                            unitInr: slabPrice,
                            mrpListPrice: list > 0 ? list : null,
                            mrpMode: list > 0 ? true : line.mrpMode,
                          })
                          onAdvance('stone_charges')
                        }}
                      />
                    ) : (
                      bandInput(f.key)
                    )}
                  </label>
                ))}
              </div>
            </>
          </>
          )}
        </div>
      </td>
    </tr>
  )
}
