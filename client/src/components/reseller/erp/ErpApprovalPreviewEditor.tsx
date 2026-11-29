'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import axios from '@/lib/axios'
import { Camera, Loader2, ScanLine, Trash2, X } from 'lucide-react'
import {
  erpBtnGhost,
  erpBtnPrimary,
  erpCardCls,
  erpErr,
  erpInputCls,
  type ErpBill,
  type ErpBillLine,
  type ErpProductHit,
} from '@/components/reseller/erp/erp-ui'
import { appAlert } from '@/lib/app-notice'
import { defaultHsnCode, defaultInvoiceItemName } from '@/lib/erp-invoice-defaults'
import { applyPieceSlabToLine } from '@/lib/erp-piece-slab-pricing'
import { computeLineTotal, type ErpRateSlab, parseSlabSettingsFromUser } from '@/lib/erp-billing-pricing'
import { formatMetalGm } from '@/lib/erp-ledger-metal'
import { billWeightGm } from '@/lib/erp-bill-metal-totals'
import type { ErpBillSession } from '@/lib/erp-bill-session'
import { ErpCameraScannerModal } from '@/components/reseller/erp/ErpCameraScannerModal'

function lineBarcodeKey(line: ErpBillLine) {
  return String(line.barcode || line.code || '').trim().toLowerCase()
}

function productToApprovalLine(
  p: ErpProductHit,
  code: string,
  slab: ErpRateSlab,
  template: ErpBillLine | null,
): ErpBillLine {
  const metal = String(p.metal_type || template?.metal_type || 'silver').toLowerCase()
  const wt = Number(p.net_weight ?? p.gross_weight ?? 0) || 0
  const base: ErpBillLine = {
    barcode: code,
    code,
    name: p.product_name || p.name || code,
    sku: p.sku || undefined,
    style_code: p.style_code || undefined,
    size: p.size ?? null,
    qty: 1,
    originalWeightGm: wt,
    weightGm: wt,
    gross_weight: p.gross_weight ?? null,
    bag_wt: p.bag_wt ?? null,
    bags: p.bags ?? null,
    purity: p.purity ?? template?.purity ?? (metal.includes('silver') ? 925 : null),
    wastage_pct: p.wastage_pct ?? template?.wastage_pct ?? null,
    ratePerGram: template?.ratePerGram ?? null,
    rateLocked: template?.rateLocked,
    mc_rate: p.mc_rate ?? template?.mc_rate ?? null,
    mc_rate_catalog: p.mc_rate ?? null,
    mc_type: p.mc_type ?? template?.mc_type ?? null,
    mc_rate_slab_r: p.mc_rate_slab_r ?? null,
    mc_rate_slab_r1: p.mc_rate_slab_r1 ?? null,
    mc_rate_slab_w: p.mc_rate_slab_w ?? null,
    mc_rate_slab_f: p.mc_rate_slab_f ?? null,
    metal_slab_r_pct: p.metal_slab_r_pct ?? null,
    metal_slab_r1_pct: p.metal_slab_r1_pct ?? null,
    metal_slab_w_pct: p.metal_slab_w_pct ?? null,
    metal_slab_f_pct: p.metal_slab_f_pct ?? null,
    box_charges: p.box_charges ?? 0,
    stone_charges: p.stone_charges ?? 0,
    stone_wt: p.stone_wt ?? null,
    metal_type: p.metal_type || template?.metal_type || 'silver',
    item_code: p.item_code ?? undefined,
    imageUrl: p.image_url ?? null,
    stock_piece_id: p.id,
    lineTotalInr: null,
    invoice_item_name:
      (p as ErpProductHit & { invoice_item_name?: string }).invoice_item_name ||
      (template && String(template.metal_type || '').toLowerCase() === metal
        ? template.invoice_item_name
        : null) ||
      defaultInvoiceItemName(metal, p.product_name || p.name),
    hsn_code: (p as ErpProductHit & { hsn_code?: string }).hsn_code || defaultHsnCode(metal),
  }
  return applyPieceSlabToLine(base, slab)
}

export function ErpApprovalPreviewEditor({
  bill,
  slabSettingsRaw,
  onClose,
  onSaved,
  onPreviewPdf,
}: {
  bill: ErpBill
  slabSettingsRaw: unknown
  onClose: () => void
  onSaved: (next: ErpBill) => void
  onPreviewPdf: (id: number) => void
}) {
  const session = (bill.session || {}) as ErpBillSession
  const slab = (String(session.rateSlab || 'R').toUpperCase() as ErpRateSlab) || 'R'
  const slabSettings = parseSlabSettingsFromUser(slabSettingsRaw)
  const goldPerG = Number(session.goldPerG) || 0
  const silverPerG = Number(session.silverPerG) || 0
  const [lines, setLines] = useState<ErpBillLine[]>(() => [...(bill.lines || [])])
  const [scanCode, setScanCode] = useState('')
  const [scanBusy, setScanBusy] = useState(false)
  const [saveBusy, setSaveBusy] = useState(false)
  const [highlight, setHighlight] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [dirty, setDirty] = useState(false)
  const scanRef = useRef<HTMLInputElement>(null)
  const rowRefs = useRef<Record<number, HTMLTableRowElement | null>>({})

  useEffect(() => {
    scanRef.current?.focus()
  }, [])

  const priceLine = useCallback(
    (line: ErpBillLine): ErpBillLine => {
      const total = computeLineTotal(
        line,
        session.displayRates,
        slab,
        slabSettings,
        session.wholesaleGold ?? null,
        session.wholesaleSilver ?? null,
        goldPerG,
        silverPerG,
      )
      return { ...line, lineTotalInr: total }
    },
    [session, slab, slabSettings, goldPerG, silverPerG],
  )

  const scanWithCode = async (rawCode: string) => {
    const code = rawCode.trim()
    if (!code || scanBusy) return
    const existingIdx = lines.findIndex((l) => lineBarcodeKey(l) === code.toLowerCase())
    if (existingIdx >= 0) {
      setHighlight(code.toLowerCase())
      setBanner(`Already on this approval — ${code} highlighted. Scan another, or remove it.`)
      setScanCode('')
      rowRefs.current[existingIdx]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      scanRef.current?.focus()
      return
    }
    setScanBusy(true)
    setBanner(null)
    try {
      const res = await axios.get<{ product: ErpProductHit }>('/api/reseller/erp/products/lookup', {
        params: { code },
      })
      const metal = String(res.data.product.metal_type || '').toLowerCase()
      const metalTemplate =
        lines.find((l) => String(l.metal_type || '').toLowerCase() === metal) || null
      const template = metalTemplate || lines[0] || null
      const raw = productToApprovalLine(res.data.product, code, slab, template)
      const line = priceLine(raw)
      setLines((prev) => [...prev, line])
      setDirty(true)
      setScanCode('')
      setHighlight(null)
    } catch (e) {
      const err = e as { response?: { status?: number; data?: { error?: string } } }
      setBanner(err.response?.data?.error || erpErr(e))
      setScanCode('')
    } finally {
      setScanBusy(false)
      scanRef.current?.focus()
    }
  }

  const scan = async () => scanWithCode(scanCode)

  const removeAt = (idx: number) => {
    const key = lineBarcodeKey(lines[idx] || {})
    setLines((prev) => prev.filter((_, i) => i !== idx))
    setDirty(true)
    setHighlight((h) => (h && h === key ? null : h))
  }

  const save = async () => {
    if (!lines.length) {
      setBanner('Keep at least one piece, or return this approval to an estimate.')
      return
    }
    setSaveBusy(true)
    try {
      const res = await axios.put<{ bill: ErpBill }>(`/api/reseller/erp/approvals/${bill.id}/lines`, {
        lines,
      })
      setDirty(false)
      onSaved(res.data.bill)
      appAlert('Approval pieces saved. Delivery challan weights and amounts are updated.', 'success')
      return res.data.bill
    } catch (e) {
      setBanner(erpErr(e))
    } finally {
      setSaveBusy(false)
    }
  }

  const wt = billWeightGm({ ...bill, lines })
  const amt = lines.reduce((s, l) => s + (Number(l.lineTotalInr) || 0), 0)

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4">
      <div
        className={`${erpCardCls} flex max-h-[100dvh] w-full max-w-4xl flex-col overflow-hidden rounded-none sm:max-h-[90vh] sm:rounded-2xl`}
      >
        <div className="flex items-start justify-between gap-2 border-b border-[var(--color-slate-700,#e8e4df)] pb-3">
          <div>
            <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
              Approval preview · {bill.bill_number}
            </p>
            <p className="mt-0.5 text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              {bill.customer_name || 'Walk-in'} · {lines.length} pcs · {formatMetalGm(wt) || '0 g'} · ₹
              {Math.round(amt).toLocaleString('en-IN')}
            </p>
          </div>
          <button type="button" className={erpBtnGhost} onClick={onClose} aria-label="Close">
            <X className="size-4" />
          </button>
        </div>

        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault()
            void scan()
          }}
        >
          <label className="relative min-w-0 flex-1 text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            Scan barcode
            <input
              ref={scanRef}
              className={`${erpInputCls} mt-1 pr-10`}
              value={scanCode}
              onChange={(e) => setScanCode(e.target.value)}
              placeholder="Scan to add, or scan an existing piece to highlight"
              autoComplete="off"
              inputMode="text"
            />
            <ScanLine className="pointer-events-none absolute right-3 top-9 size-4 text-[var(--color-jewelry-black,#1a1814)]/35" />
          </label>
          <div className="flex gap-2 sm:mt-5">
            <button type="submit" className={`${erpBtnPrimary} flex-1`} disabled={scanBusy || !scanCode.trim()}>
              {scanBusy ? <Loader2 className="size-4 animate-spin" /> : null}
              Scan
            </button>
            <button
              type="button"
              className={erpBtnGhost}
              onClick={() => setCameraOpen(true)}
              aria-label="Open camera scanner"
            >
              <Camera className="size-4" />
            </button>
          </div>
        </form>

        {banner ? (
          <p className="mt-2 whitespace-pre-line rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950">
            {banner}
          </p>
        ) : null}

        <div className="mt-3 min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="sticky top-0 bg-white text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/55">
              <tr>
                <th className="px-2 py-2">#</th>
                <th className="px-2 py-2">Barcode</th>
                <th className="px-2 py-2">SKU</th>
                <th className="px-2 py-2">Product</th>
                <th className="px-2 py-2 text-right">Net wt</th>
                <th className="px-2 py-2 text-right">Amount</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, idx) => {
                const key = lineBarcodeKey(line)
                const on = highlight && key === highlight
                return (
                  <tr
                    key={`${key}-${idx}`}
                    ref={(el) => {
                      rowRefs.current[idx] = el
                    }}
                    className={`border-t border-[var(--color-slate-700,#e8e4df)]/60 text-[var(--color-jewelry-black,#1a1814)] ${
                      on ? 'bg-amber-100 ring-2 ring-inset ring-amber-400' : ''
                    }`}
                  >
                    <td className="px-2 py-2.5 tabular-nums">{idx + 1}</td>
                    <td className="px-2 py-2.5 font-mono text-[11px] font-semibold">{line.barcode || line.code}</td>
                    <td className="px-2 py-2.5">{line.sku || '—'}</td>
                    <td className="px-2 py-2.5">{line.name || '—'}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">
                      {Number(line.originalWeightGm ?? line.weightGm ?? 0).toFixed(3)}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums">
                      ₹{Math.round(Number(line.lineTotalInr) || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="px-2 py-2.5">
                      <button
                        type="button"
                        className="inline-flex size-9 items-center justify-center rounded-lg border border-rose-200 text-rose-700"
                        title="Remove from approval (goes to stock)"
                        onClick={() => removeAt(idx)}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap gap-2 border-t border-[var(--color-slate-700,#e8e4df)] pt-3">
          <button type="button" className={erpBtnPrimary} disabled={saveBusy} onClick={() => void save()}>
            {saveBusy ? <Loader2 className="size-4 animate-spin" /> : null}
            Save
          </button>
          <button
            type="button"
            className={erpBtnGhost}
            onClick={() => {
              if (dirty) {
                setBanner('Save first so the delivery challan PDF uses the updated weight and amount.')
                return
              }
              onPreviewPdf(bill.id)
            }}
          >
            Preview PDF
          </button>
          <button type="button" className={erpBtnGhost} onClick={onClose}>
            Close
          </button>
        </div>
        <ErpCameraScannerModal
          open={cameraOpen}
          onClose={() => setCameraOpen(false)}
          onScan={(code) => {
            setCameraOpen(false)
            void scanWithCode(code)
          }}
        />
      </div>
    </div>
  )
}
