'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useErpModuleSession } from '@/hooks/useErpModuleSession'
import axios from '@/lib/axios'
import { useAuth } from '@/hooks/useAuth'
import { useErpOperator } from '@/context/ErpOperatorContext'
import { type WholesaleUserFields } from '@/lib/customer-tier'
import {
  erpBtnGhost,
  erpBtnPrimary,
  erpCardCls,
  erpErr,
  erpInputCls,
  type ErpBill,
} from '@/components/reseller/erp/erp-ui'
import { ErpDateInput } from '@/components/reseller/erp/ErpDateInput'
import { ErpBillPreviewModal } from '@/components/reseller/erp/ErpBillPreviewModal'
import { formatErpInr, resellerErpModulePath } from '@/lib/reseller-erp-modules'
import { appConfirm } from '@/lib/app-notice'
import {
  erpDateFilterToIso,
  formatErpDateDdMmYyyy,
  isoToDdMmYyyyInput,
  erpDefaultHistoryFromIso,
} from '@/lib/erp-date-format'
import { sortErpBillsDesc } from '@/lib/erp-bill-sort'
import { billWeightGm } from '@/lib/erp-bill-metal-totals'
import { previewMetalIssuePdf } from '@/lib/erp-metal-issue-pdf'
import { downloadSalesBillsListExcel } from '@/lib/erp-bill-excel-export'
import { Eye, FileSpreadsheet, FileText, Loader2, Scale, Trash2 } from 'lucide-react'
import Link from 'next/link'

export function ErpMetalIssueWorkspace() {
  const { canDeleteRecords, canAccessModule } = useErpOperator()
  const auth = useAuth()
  const brandLabel = useMemo(() => {
    const name = auth.user && (auth.user as WholesaleUserFields).business_name
    return typeof name === 'string' && name.trim() ? name.trim() : 'Our store'
  }, [auth.user])

  const [bills, setBills] = useState<ErpBill[]>([])
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  const [from, setFrom] = useState(() => isoToDdMmYyyyInput(erpDefaultHistoryFromIso()))
  const [to, setTo] = useState('')
  const [onDate, setOnDate] = useState('')
  const [viewBill, setViewBill] = useState<ErpBill | null>(null)
  const [actionId, setActionId] = useState<number | null>(null)

  const sessionRestore = useErpModuleSession(
    'metal-issue',
    () => ({ q, from, to, onDate }),
    [q, from, to, onDate],
  )
  const sessionAppliedRef = useRef(false)
  useEffect(() => {
    if (sessionAppliedRef.current || !sessionRestore) return
    sessionAppliedRef.current = true
    if (sessionRestore.q) setQ(sessionRestore.q)
    if (sessionRestore.from) setFrom(sessionRestore.from)
    if (sessionRestore.to) setTo(sessionRestore.to)
    if (sessionRestore.onDate) setOnDate(sessionRestore.onDate)
  }, [sessionRestore])

  const load = useCallback(async () => {
    const params: Record<string, string> = { bill_type: 'metal_issue' }
    if (q.trim()) params.q = q.trim()
    const onIso = erpDateFilterToIso(onDate)
    if (onIso) params.on = onIso
    else {
      const fromIso = erpDateFilterToIso(from)
      const toIso = erpDateFilterToIso(to)
      if (fromIso) params.from = fromIso
      if (toIso) params.to = toIso
    }
    try {
      const res = await axios.get<{ bills: ErpBill[] }>('/api/reseller/erp/bills', { params })
      setBills(
        sortErpBillsDesc(
          (res.data.bills || []).filter((b) => String(b.bill_type || '').toLowerCase() === 'metal_issue'),
        ),
      )
    } catch (e) {
      console.error('metal issues load:', e)
      setBills([])
    }
  }, [q, from, to, onDate])

  useEffect(() => {
    const t = setTimeout(() => {
      void load()
    }, 200)
    return () => clearTimeout(t)
  }, [load])

  const issueNetGm = (b: ErpBill) => {
    const line = b.lines?.[0]
    const fromLine = Number(line?.weightGm)
    if (Number.isFinite(fromLine) && fromLine > 0) return fromLine
    const session = (b.session || {}) as Record<string, unknown>
    const fromSession = Number(session.metal_gm)
    if (Number.isFinite(fromSession) && fromSession > 0) return fromSession
    return billWeightGm(b)
  }

  const issuedWeight = useMemo(() => bills.reduce((s, b) => s + issueNetGm(b), 0), [bills])
  const issuedValue = useMemo(
    () => bills.reduce((s, b) => s + (Number(b.total_inr) || 0), 0),
    [bills],
  )

  const openPreview = async (id: number) => {
    setActionId(id)
    try {
      const res = await axios.get<{ bill: ErpBill }>(`/api/reseller/erp/bills/${id}`)
      setViewBill(res.data.bill)
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setActionId(null)
    }
  }

  const downloadPdf = async (id: number) => {
    setBusy(true)
    try {
      const res = await axios.get<{ bill: ErpBill }>(`/api/reseller/erp/bills/${id}`)
      await previewMetalIssuePdf({ bill: res.data.bill, shopName: brandLabel })
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const deleteOne = async (id: number) => {
    if (!(await appConfirm('Delete this metal issue (SIV)? Number can be reused.'))) return
    setBusy(true)
    try {
      await axios.delete(`/api/reseller/erp/bills/${id}`)
      if (viewBill?.id === id) setViewBill(null)
      await load()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const exportExcel = async () => {
    setBusy(true)
    try {
      await downloadSalesBillsListExcel(bills, auth.user)
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  if (!canAccessModule('metal-issue')) {
    return (
      <div className={`${erpCardCls} py-10 text-center text-sm text-[var(--color-jewelry-black,#1a1814)]/60`}>
        You do not have access to Metal Issue. Ask an admin to enable this tab for your login.
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
            <Scale className="size-4 text-[var(--kc-accent,#c41e3a)]" />
            Metal Issue (SIV)
          </p>
          <p className="mt-1 text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            Metal issued to customers from Ledger · Add Payment. Create issues there; they appear here as SIV0001…
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={resellerErpModulePath('ledger')} className={erpBtnGhost}>
            Open ledger
          </Link>
          <button type="button" className={erpBtnGhost} disabled={busy || !bills.length} onClick={() => void exportExcel()}>
            <FileSpreadsheet className="size-4" />
            Excel
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: 'Issues in view', value: String(bills.length) },
          { label: 'Issued weight', value: `${issuedWeight.toFixed(3)} g` },
          { label: 'Issued value', value: formatErpInr(issuedValue) },
          { label: 'Today', value: String(bills.filter((b) => formatErpDateDdMmYyyy(b.bill_date) === formatErpDateDdMmYyyy(new Date().toISOString())).length) },
        ].map((c) => (
          <div key={c.label} className="rounded-2xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              {c.label}
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">{c.value}</p>
          </div>
        ))}
      </div>

      <div className={`${erpCardCls} grid gap-3 sm:grid-cols-2 lg:grid-cols-4`}>
        <input
          className={erpInputCls}
          placeholder="Search SIV no, customer…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          From (dd/mm/yyyy)
          <ErpDateInput className={`${erpInputCls} mt-1`} value={from} onChange={setFrom} />
        </label>
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          To (dd/mm/yyyy)
          <ErpDateInput className={`${erpInputCls} mt-1`} value={to} onChange={setTo} />
        </label>
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          On date (dd/mm/yyyy)
          <ErpDateInput className={`${erpInputCls} mt-1`} value={onDate} onChange={setOnDate} />
        </label>
      </div>

      <div className={`${erpCardCls} overflow-x-auto p-0`}>
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)] text-left text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              <th className="px-3 py-2.5 font-semibold">SIV no</th>
              <th className="px-3 py-2.5 font-semibold">Date</th>
              <th className="px-3 py-2.5 font-semibold">Customer</th>
              <th className="px-3 py-2.5 font-semibold">Narration</th>
              <th className="px-3 py-2.5 font-semibold text-right">Weight</th>
              <th className="px-3 py-2.5 font-semibold text-right">Amount</th>
              <th className="px-3 py-2.5 font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {bills.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-[var(--color-jewelry-black,#1a1814)]/45">
                  No metal issues in this period. Issue metal from Ledger → Add payment → Metal issued to customer.
                </td>
              </tr>
            ) : (
              bills.map((b) => {
                const session = (b.session || {}) as Record<string, unknown>
                return (
                  <tr key={b.id} className="border-b border-[var(--color-slate-700,#e8e4df)]/70">
                    <td className="px-3 py-2.5 font-semibold text-emerald-800">{b.bill_number}</td>
                    <td className="px-3 py-2.5">{formatErpDateDdMmYyyy(b.bill_date || b.created_at)}</td>
                    <td className="px-3 py-2.5">{b.customer_name || '—'}</td>
                    <td className="max-w-[220px] truncate px-3 py-2.5 text-xs text-[var(--color-jewelry-black,#1a1814)]/70">
                      {String(session.estimateNarration || b.notes || '—')}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{issueNetGm(b).toFixed(3)} g</td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{formatErpInr(b.total_inr)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          className={erpBtnGhost}
                          disabled={actionId === b.id}
                          onClick={() => void openPreview(b.id)}
                          aria-label="Preview"
                        >
                          {actionId === b.id ? <Loader2 className="size-3.5 animate-spin" /> : <Eye className="size-3.5" />}
                        </button>
                        <button
                          type="button"
                          className={erpBtnGhost}
                          disabled={busy}
                          onClick={() => void downloadPdf(b.id)}
                          aria-label="PDF"
                        >
                          <FileText className="size-3.5" />
                        </button>
                        {canDeleteRecords ? (
                          <button
                            type="button"
                            className={erpBtnGhost}
                            disabled={busy}
                            onClick={() => void deleteOne(b.id)}
                            aria-label="Delete"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {viewBill ? (
        <ErpBillPreviewModal bill={viewBill} kind="sale" onClose={() => setViewBill(null)} />
      ) : null}
    </div>
  )
}