'use client'

import { useCallback, useRef, useState } from 'react'
import axios from '@/lib/axios'
import { Loader2, Search } from 'lucide-react'
import { erpBtnPrimary, erpCardCls, erpErr, erpInputCls, useErpErrorFlash } from '@/components/reseller/erp/erp-ui'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'

type TraceDoc = {
  source?: string
  bill_id?: number
  bill_number?: string
  bill_type?: string
  customer_name?: string | null
  status?: string
  bill_date?: string
  created_at?: string
  created_by_name?: string | null
  lane?: string
}

type TracePayload = {
  query: string
  piece: {
    barcode?: string
    stock_barcode?: string
    sku?: string
    style_code?: string
    product_name?: string
    status?: string
    avg_weight?: number | null
    metal_type?: string
    rfid_tag?: string | null
    updated_at?: string
    created_at?: string
  } | null
  split_parent?: { barcode: string; status?: string } | null
  split_children?: { barcode: string; status?: string; avg_weight?: number | null }[]
  batch?: { id: string; batch_label?: string; created_at?: string } | null
  purchase_voucher?: { pv_number?: string; metal_type?: string; status?: string } | null
  import_batch?: { source_filename?: string; created_at?: string; piece_count?: number } | null
  sold_bill?: {
    bill_number?: string
    customer_name?: string | null
    bill_date?: string
    created_by_name?: string | null
  } | null
  documents: TraceDoc[]
  shadow_documents: TraceDoc[]
  tag_operations: {
    operation_type: string
    source_barcodes?: string[]
    result_barcodes?: string[]
    created_at?: string
    performed_by_name?: string | null
  }[]
  timeline: {
    at?: string
    kind?: string
    title?: string
    detail?: string
    by?: string | null
  }[]
}

function whenLabel(iso?: string | null) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${formatErpDateDdMmYyyy(iso)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function billTypeLabel(t?: string) {
  const k = String(t || '').toLowerCase()
  if (k === 'estimate') return 'Estimate'
  if (k === 'approval') return 'Approval'
  if (k === 'sale') return 'Sales bill'
  if (k === 'credit' || k === 'sales_return') return 'Credit note'
  if (k === 'debit') return 'Debit note'
  return t || 'Bill'
}

export function ErpTagLookupWorkspace() {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [trace, setTrace] = useState<TracePayload | null>(null)
  const [err, setErr] = useErpErrorFlash()
  const inputRef = useRef<HTMLInputElement>(null)

  const runLookup = useCallback(
    async (raw: string) => {
      const q = raw.trim()
      if (!q) return
      setBusy(true)
      setErr(null)
      setTrace(null)
      try {
        const res = await axios.get<TracePayload>('/api/reseller/erp/tags/trace', { params: { q } })
        setTrace(res.data)
        setCode(q)
      } catch (e) {
        setErr(erpErr(e))
      } finally {
        setBusy(false)
        inputRef.current?.focus()
      }
    },
    [setErr],
  )

  const openDocs = (trace?.documents || []).filter((d) => {
    const k = String(d.bill_type || '').toLowerCase()
    return k === 'estimate' || k === 'approval'
  })
  const saleDocs = (trace?.documents || []).filter((d) => {
    const k = String(d.bill_type || '').toLowerCase()
    return k === 'sale' || String(d.status || '').toLowerCase() === 'billed'
  })

  const piece = trace?.piece

  return (
    <div className="space-y-4">
      <div className={erpCardCls}>
        <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Tag lookup</p>
        <p className="mt-1 text-xs leading-relaxed text-[var(--color-jewelry-black,#1a1814)]/60">
          Scan or type a barcode. See stock batch / PV, estimates & approvals, sales bills, lane bills, splits, and tag
          operations.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            ref={inputRef}
            className={`${erpInputCls} min-h-[44px] flex-1 font-mono text-sm`}
            placeholder="Scan barcode…"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void runLookup(code)
              }
            }}
          />
          <button
            type="button"
            className={`${erpBtnPrimary} min-h-[44px] w-full sm:w-auto`}
            disabled={busy}
            onClick={() => void runLookup(code)}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
            Look up
          </button>
        </div>
        {err ? <p className="mt-2 text-xs font-medium text-rose-800">{err}</p> : null}
      </div>

      {trace ? (
        <>
          <div className={erpCardCls}>
            <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              Current tag
            </p>
            {piece ? (
              <div className="mt-2 space-y-1 text-sm text-[var(--color-jewelry-black,#1a1814)]">
                <p className="font-mono text-base font-bold">{piece.barcode || piece.stock_barcode}</p>
                <p>
                  {[piece.style_code, piece.sku, piece.product_name].filter(Boolean).join(' · ')}
                </p>
                <p className="text-xs text-[var(--color-jewelry-black,#1a1814)]/65">
                  Status: <strong>{piece.status}</strong>
                  {piece.metal_type ? ` · ${piece.metal_type}` : ''}
                  {piece.avg_weight != null ? ` · ${piece.avg_weight} g` : ''}
                  {piece.rfid_tag ? ` · RFID ${piece.rfid_tag}` : ''}
                </p>
              </div>
            ) : (
              <p className="mt-2 text-sm text-[var(--color-jewelry-black,#1a1814)]/70">
                No live stock row for <span className="font-mono font-semibold">{trace.query}</span> — history from bills
                and operations below.
              </p>
            )}
            {(trace.batch || trace.purchase_voucher || trace.import_batch) && (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {trace.batch ? (
                  <div className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 py-2 text-xs">
                    <p className="font-semibold text-[var(--color-jewelry-black,#1a1814)]">Stock batch</p>
                    <p className="mt-0.5 text-[var(--color-jewelry-black,#1a1814)]/75">
                      {trace.batch.batch_label || trace.batch.id}
                    </p>
                    {trace.purchase_voucher?.pv_number ? (
                      <p className="mt-1 font-medium text-emerald-900">PV {trace.purchase_voucher.pv_number}</p>
                    ) : null}
                  </div>
                ) : null}
                {trace.import_batch ? (
                  <div className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 py-2 text-xs">
                    <p className="font-semibold text-[var(--color-jewelry-black,#1a1814)]">Import file</p>
                    <p className="mt-0.5 text-[var(--color-jewelry-black,#1a1814)]/75">
                      {trace.import_batch.source_filename || 'Upload'}
                    </p>
                    <p className="mt-1 text-[var(--color-jewelry-black,#1a1814)]/55">
                      {whenLabel(trace.import_batch.created_at)}
                    </p>
                  </div>
                ) : null}
              </div>
            )}
            {trace.sold_bill?.bill_number ? (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                Billed in <strong>{trace.sold_bill.bill_number}</strong>
                {trace.sold_bill.customer_name ? ` · ${trace.sold_bill.customer_name}` : ''}
              </p>
            ) : null}
            {trace.split_parent ? (
              <p className="mt-2 text-xs text-[var(--color-jewelry-black,#1a1814)]/70">
                Split from <span className="font-mono font-semibold">{trace.split_parent.barcode}</span>
              </p>
            ) : null}
            {trace.split_children?.length ? (
              <div className="mt-2">
                <p className="text-xs font-semibold text-[var(--color-jewelry-black,#1a1814)]">Split children</p>
                <ul className="mt-1 space-y-1 text-xs text-[var(--color-jewelry-black,#1a1814)]/80">
                  {trace.split_children.map((c) => (
                    <li key={c.barcode} className="font-mono">
                      {c.barcode}
                      <span className="ml-2 font-sans opacity-70">({c.status})</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          {openDocs.length ? (
            <div className={erpCardCls}>
              <p className="mb-2 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Estimates / approvals</p>
              <ul className="space-y-2 text-xs">
                {openDocs.map((d, i) => (
                  <li
                    key={`${d.bill_id}-${i}`}
                    className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] px-3 py-2 text-[var(--color-jewelry-black,#1a1814)]"
                  >
                    <span className="font-semibold">
                      {billTypeLabel(d.bill_type)} {d.bill_number}
                    </span>
                    {d.customer_name ? ` · ${d.customer_name}` : ''}
                    <span className="mt-0.5 block text-[var(--color-jewelry-black,#1a1814)]/55">
                      {whenLabel(d.created_at || d.bill_date)}
                      {d.created_by_name ? ` · ${d.created_by_name}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {saleDocs.length ? (
            <div className={erpCardCls}>
              <p className="mb-2 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Sales & billed</p>
              <ul className="space-y-2 text-xs">
                {saleDocs.map((d, i) => (
                  <li
                    key={`sale-${d.bill_id}-${i}`}
                    className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] px-3 py-2 text-[var(--color-jewelry-black,#1a1814)]"
                  >
                    <span className="font-semibold">{d.bill_number}</span>
                    {d.customer_name ? ` · ${d.customer_name}` : ''}
                    <span className="mt-0.5 block text-[var(--color-jewelry-black,#1a1814)]/55">
                      {whenLabel(d.created_at || d.bill_date)}
                      {d.created_by_name ? ` · ${d.created_by_name}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {trace.shadow_documents?.length ? (
            <div className={erpCardCls}>
              <p className="mb-2 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Lane (Jainav) bills</p>
              <ul className="space-y-2 text-xs">
                {trace.shadow_documents.map((d, i) => (
                  <li
                    key={`sh-${d.bill_id}-${i}`}
                    className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] px-3 py-2 text-[var(--color-jewelry-black,#1a1814)]"
                  >
                    <span className="font-semibold">{d.bill_number}</span>
                    {d.lane ? ` · ${d.lane}` : ''}
                    {d.customer_name ? ` · ${d.customer_name}` : ''}
                    <span className="mt-0.5 block text-[var(--color-jewelry-black,#1a1814)]/55">
                      {whenLabel(d.created_at || d.bill_date)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className={erpCardCls}>
            <p className="mb-2 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">History</p>
            {trace.timeline?.length ? (
              <ul className="max-h-[420px] space-y-2 overflow-y-auto text-xs">
                {trace.timeline.map((t, i) => (
                  <li
                    key={`${t.at}-${i}`}
                    className="border-l-2 border-emerald-600/40 py-1 pl-3 text-[var(--color-jewelry-black,#1a1814)]"
                  >
                    <p className="font-semibold">{t.title}</p>
                    {t.detail ? <p className="text-[var(--color-jewelry-black,#1a1814)]/70">{t.detail}</p> : null}
                    <p className="mt-0.5 text-[var(--color-jewelry-black,#1a1814)]/50">
                      {whenLabel(t.at)}
                      {t.by ? ` · ${t.by}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">No history rows for this code.</p>
            )}
          </div>
        </>
      ) : null}
    </div>
  )
}