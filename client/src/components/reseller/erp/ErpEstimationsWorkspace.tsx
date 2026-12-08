'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useErpModuleSession } from '@/hooks/useErpModuleSession'
import Link from 'next/link'
import axios from '@/lib/axios'
import {
  erpBtnGhost,
  erpBtnPrimary,
  erpCardCls,
  erpErr,
  erpInputCls,
  type ErpBill,
} from '@/components/reseller/erp/erp-ui'
import { ErpQuotePdfButton } from '@/components/reseller/erp/ErpQuotePdfShare'
import { ErpBillPreviewModal } from '@/components/reseller/erp/ErpBillPreviewModal'
import { ErpDateInput } from '@/components/reseller/erp/ErpDateInput'
import { formatErpInr, resellerErpModulePath } from '@/lib/reseller-erp-modules'
import { appAlert, appConfirm } from '@/lib/app-notice'
import { downloadBillDetailExcel, downloadEstimatesDetailExcel } from '@/lib/erp-bill-excel-export'
import {
  formatDuplicateBarcodeMessage,
  validateEstimatesForCombinedBilling,
} from '@/lib/erp-combine-estimates'
import { collectRunningTagBarcodeKeys } from '@/lib/erp-running-tag-barcode'
import { erpDateFilterToIso, formatErpDateDdMmYyyy, isoToDdMmYyyyInput, erpDefaultHistoryFromIso } from '@/lib/erp-date-format'
import { sortErpBillsDesc } from '@/lib/erp-bill-sort'
import { summarizeBillsMetalTotals } from '@/lib/erp-bill-metal-totals'
import { useJewelleryLedgerMetalEnabled } from '@/hooks/useJewelleryLedgerMetalEnabled'
import { formatMetalLedgerBillListTotal } from '@/lib/erp-metal-ledger-display'
import { useAuth } from '@/hooks/useAuth'
import { useErpOperator } from '@/context/ErpOperatorContext'
import { type WholesaleUserFields } from '@/lib/customer-tier'
import {
  ESTIMATE_FILTER_STATUSES,
  ESTIMATE_STATUSES,
  estimateStatusBadgeClass,
  formatEstimateStatusLabel,
  isEstimateBilled,
  resolveBillEstimateStatus,
} from '@/lib/erp-estimate-status'
import type { ErpBillSession } from '@/lib/erp-bill-session'
import {
  ClipboardList,
  Download,
  Eye,
  FileSpreadsheet,
  Loader2,
  Pencil,
  ScrollText,
  ShoppingCart,
  Trash2,
} from 'lucide-react'
import { ErpApprovalIssueModal } from '@/components/reseller/erp/ErpApprovalIssueModal'

const STATUSES = ESTIMATE_STATUSES
const FILTER_STATUSES = ESTIMATE_FILTER_STATUSES

function sortEstimatesDesc(list: ErpBill[]): ErpBill[] {
  return sortErpBillsDesc(list)
}

export function ErpEstimationsWorkspace() {
  const { enabled: metalLedgerOn } = useJewelleryLedgerMetalEnabled()
  const { canDeleteRecords, canAccessModule } = useErpOperator()
  const canIssueApproval = canAccessModule('approval-issue')
  const auth = useAuth()
  const brandLabel =
    (auth.user as WholesaleUserFields)?.business_name?.trim() || 'Our store'

  const [bills, setBills] = useState<ErpBill[]>([])
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [from, setFrom] = useState(() => isoToDdMmYyyyInput(erpDefaultHistoryFromIso()))
  const [to, setTo] = useState('')
  const [onDate, setOnDate] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [previewBill, setPreviewBill] = useState<ErpBill | null>(null)
  const [statusBusyId, setStatusBusyId] = useState<number | null>(null)
  const [issueBill, setIssueBill] = useState<ErpBill | null>(null)
  const [issueBusy, setIssueBusy] = useState(false)

  const sessionRestore = useErpModuleSession(
    'estimations',
    () => ({ q, status, from, to, onDate }),
    [q, status, from, to, onDate],
  )
  const sessionAppliedRef = useRef(false)
  useEffect(() => {
    if (sessionAppliedRef.current || !sessionRestore) return
    sessionAppliedRef.current = true
    if (sessionRestore.q) setQ(sessionRestore.q)
    if (sessionRestore.status) setStatus(sessionRestore.status)
    if (sessionRestore.from) setFrom(sessionRestore.from)
    if (sessionRestore.to) setTo(sessionRestore.to)
    if (sessionRestore.onDate) setOnDate(sessionRestore.onDate)
  }, [sessionRestore])

  const load = useCallback(async () => {
    const params: Record<string, string> = { bill_type: 'estimate' }
    if (q.trim()) params.q = q.trim()
    if (status) params.status = status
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
      const list = (res.data.bills || []).filter(
        (b) => String(b.bill_type || '').toLowerCase() === 'estimate',
      )
      const filtered =
        status === 'billed'
          ? list.filter((b) => isEstimateBilled(b))
          : status === 'unbilled'
            ? list.filter((b) => !isEstimateBilled(b))
            : list
      setBills(sortEstimatesDesc(filtered))
      setSelected(new Set())
    } catch (e) {
      console.error('erp estimations load:', e)
      try {
        const res = await axios.get<{ bills: ErpBill[] }>('/api/reseller/erp/bills')
        setBills(
          sortEstimatesDesc(
            (res.data.bills || []).filter((b) => String(b.bill_type || '').toLowerCase() === 'estimate'),
          ),
        )
        setSelected(new Set())
      } catch {
        setBills([])
      }
    }
  }, [q, status, from, to, onDate])

  useEffect(() => {
    const t = setTimeout(() => {
      void load().catch(() => setBills([]))
    }, 200)
    return () => clearTimeout(t)
  }, [load])

  const stats = useMemo(() => {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    let totalValue = 0
    let monthCount = 0
    let todayCount = 0
    for (const b of bills) {
      totalValue += Number(b.total_inr) || 0
      const created = b.created_at ? new Date(b.created_at) : null
      if (created && !Number.isNaN(created.getTime())) {
        if (created >= monthStart) monthCount++
        if (created >= dayStart) todayCount++
      }
    }
    return { total: bills.length, totalValue, monthCount, todayCount }
  }, [bills])

  const metal = useMemo(() => summarizeBillsMetalTotals(bills), [bills])

  const periodMetalLabel = onDate.trim()
    ? `On ${onDate.trim()}`
    : from.trim() || to.trim()
      ? 'Selected period'
      : 'Last 3 days'

  const toggleAll = () => {
    if (selected.size === bills.length) setSelected(new Set())
    else setSelected(new Set(bills.map((b) => b.id)))
  }

  const toggleOne = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const issueApproval = async (payload: {
    narration: string
    item_customer_name?: string
    staff_name?: string
  }) => {
    if (!issueBill) return
    const estimateNo = String(issueBill.bill_number || '').trim()
    setIssueBusy(true)
    try {
      const res = await axios.post<{ success?: boolean; bill?: ErpBill }>(
        '/api/reseller/erp/approvals/issue',
        {
          estimate_id: issueBill.id,
          narration: payload.narration,
          item_customer_name: payload.item_customer_name,
          staff_name: payload.staff_name,
        },
      )
      const approvalNo = String(res.data.bill?.bill_number || '').trim()
      setIssueBill(null)
      await load()
      appAlert(
        approvalNo
          ? `Estimate ${estimateNo || '—'} converted to approval ${approvalNo}.`
          : `Estimate ${estimateNo || '—'} issued as approval.`,
        'success',
      )
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setIssueBusy(false)
    }
  }

  const deleteOne = async (id: number) => {
    if (!(await appConfirm('Delete this estimation?'))) return
    setBusy(true)
    try {
      await axios.delete(`/api/reseller/erp/bills/${id}`)
      await load()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const deleteSelected = async () => {
    if (!selected.size || !(await appConfirm(`Delete ${selected.size} estimation(s)?`))) return
    setBusy(true)
    try {
      await axios.post('/api/reseller/erp/bills/bulk-delete', { ids: Array.from(selected) })
      await load()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const exportRows = async (rows: ErpBill[]) => {
    if (!rows.length) return
    setBusy(true)
    try {
      const fullRows: ErpBill[] = []
      for (const row of rows) {
        const res = await axios.get<{ bill: ErpBill }>(`/api/reseller/erp/bills/${row.id}`)
        fullRows.push(res.data.bill)
      }
      await downloadEstimatesDetailExcel(fullRows, auth.user)
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const billSelectedTogether = async () => {
    const picked = bills.filter((b) => selected.has(b.id))
    if (picked.length < 2) {
      alert('Select at least two estimations to bill together.')
      return
    }
    setBusy(true)
    try {
      const fullBills: ErpBill[] = []
      for (const row of picked) {
        const res = await axios.get<{ bill: ErpBill }>(`/api/reseller/erp/bills/${row.id}`)
        fullBills.push(res.data.bill)
      }
      let runningTagExclude = new Set<string>()
      try {
        const rt = await axios.get<{ tags?: { jewellery?: { barcode?: string }; articles?: { barcode?: string } } }>(
          '/api/reseller/erp/running-tags',
        )
        runningTagExclude = collectRunningTagBarcodeKeys(rt.data.tags ?? {})
      } catch {
        /* optional */
      }
      const validation = validateEstimatesForCombinedBilling(fullBills, runningTagExclude)
      if (!validation.ok) {
        if (validation.duplicates?.length) {
          alert(formatDuplicateBarcodeMessage(validation.duplicates))
        } else {
          alert(validation.error || 'Cannot bill these estimations together.')
        }
        return
      }
      const ids = fullBills.map((b) => b.id).join(',')
      window.location.href = `${resellerErpModulePath('billing')}?combine=${ids}`
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const changeStatus = async (id: number, nextStatus: string) => {
    const bill = bills.find((b) => b.id === id)
    if (bill && isEstimateBilled(bill)) {
      alert('This estimation is already billed — status cannot be changed.')
      return
    }
    setStatusBusyId(id)
    try {
      await axios.patch(`/api/reseller/erp/bills/${id}`, { status: nextStatus })
      setBills((prev) =>
        prev.map((b) => (b.id === id ? { ...b, status: nextStatus } : b)),
      )
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setStatusBusyId(null)
    }
  }

  const billingEditPath = (id: number) => `${resellerErpModulePath('billing')}?edit=${id}`

  const openPreview = async (id: number) => {
    setBusy(true)
    try {
      const res = await axios.get<{ bill: ErpBill }>(`/api/reseller/erp/bills/${id}`)
      setPreviewBill(res.data.bill)
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const downloadBillExcel = async (id: number) => {
    setBusy(true)
    try {
      const res = await axios.get<{ bill: ErpBill }>(`/api/reseller/erp/bills/${id}`)
      await downloadBillDetailExcel(res.data.bill, 'estimate', auth.user)
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
          <ScrollText className="size-4 text-[var(--kc-accent,#c41e3a)]" />
          Quotation history
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`${erpBtnPrimary} inline-flex min-h-[44px] items-center gap-2 px-4 text-sm`}
            disabled={busy || selected.size === 0}
            onClick={() => void exportRows(bills.filter((b) => selected.has(b.id)))}
          >
            <FileSpreadsheet className="size-4" />
            Export selected ({selected.size || 0})
          </button>
          <button
            type="button"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white"
            disabled={busy || bills.length === 0}
            onClick={() => void exportRows(bills)}
          >
            <Download className="size-4" />
            Export all in view (detail)
          </button>
          {canDeleteRecords ? (
          <button
            type="button"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-60"
            disabled={busy || selected.size === 0}
            onClick={() => void deleteSelected()}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            Delete selected
          </button>
          ) : null}
        </div>
      </div>

      <div className={`${erpCardCls} grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5`}>
        <input
          className={erpInputCls}
          placeholder="Search quote no, customer, customer number…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select className={erpInputCls} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {FILTER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {formatEstimateStatusLabel(s)}
            </option>
          ))}
        </select>
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          From (dd/mm/yyyy)
          <ErpDateInput
            className={`${erpInputCls} mt-1`}
            value={from}
            onChange={(v) => {
              setFrom(v)
              if (v.trim()) setOnDate('')
            }}
          />
        </label>
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          To (dd/mm/yyyy)
          <ErpDateInput
            className={`${erpInputCls} mt-1`}
            value={to}
            onChange={(v) => {
              setTo(v)
              if (v.trim()) setOnDate('')
            }}
          />
        </label>
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          On date (dd/mm/yyyy)
          <ErpDateInput
            className={`${erpInputCls} mt-1`}
            value={onDate}
            onChange={(v) => {
              setOnDate(v)
              if (v.trim()) {
                setFrom('')
                setTo('')
              }
            }}
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: 'Total quotations', value: String(stats.total), cls: 'bg-blue-50 text-blue-900 border-blue-100' },
          { label: 'Total value', value: formatErpInr(stats.totalValue), cls: 'bg-emerald-50 text-emerald-900 border-emerald-100' },
          { label: 'This month', value: String(stats.monthCount), cls: 'bg-violet-50 text-violet-900 border-violet-100' },
          { label: 'Today', value: String(stats.todayCount), cls: 'bg-amber-50 text-amber-900 border-amber-100' },
        ].map((c) => (
          <div key={c.label} className={`rounded-2xl border px-3 py-3 ${c.cls}`}>
            <p className="text-[10px] font-semibold uppercase tracking-wide opacity-70">{c.label}</p>
            <p className="mt-1 text-lg font-bold tabular-nums">{c.value}</p>
          </div>
        ))}
      </div>

      <div className={`${erpCardCls} space-y-2`}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: 'Gold weight', value: `${metal.goldWeightGm.toFixed(3)} g` },
            { label: 'Silver weight', value: `${metal.silverWeightGm.toFixed(3)} g` },
            { label: 'Gold value', value: formatErpInr(metal.goldValueInr) },
            { label: 'Silver value', value: formatErpInr(metal.silverValueInr) },
          ].map((c) => (
            <div
              key={c.label}
              className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)] px-3 py-2.5"
            >
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
                {c.label}
              </p>
              <p className="mt-0.5 text-sm font-bold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                {c.value}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className={`${erpCardCls} overflow-x-auto p-0`}>
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)] text-left text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              <th className="px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={bills.length > 0 && selected.size === bills.length}
                  onChange={toggleAll}
                  aria-label="Select all"
                />
              </th>
              <th className="px-3 py-2.5 font-semibold">Quote no</th>
              <th className="px-3 py-2.5 font-semibold">Date</th>
              <th className="px-3 py-2.5 font-semibold">Customer</th>
              <th className="px-3 py-2.5 font-semibold">Items</th>
              <th className="px-3 py-2.5 font-semibold">Net total</th>
              <th className="px-3 py-2.5 font-semibold">Narration</th>
              <th className="px-3 py-2.5 font-semibold">Status</th>
              <th className="px-3 py-2.5 font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {bills.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-12 text-center text-[var(--color-jewelry-black,#1a1814)]/45">
                  No estimations in this period.
                </td>
              </tr>
            ) : (
              bills.map((b) => {
                const effectiveStatus = resolveBillEstimateStatus(b)
                const billed = isEstimateBilled(b) || effectiveStatus === 'billed'
                const narration =
                  typeof (b.session as ErpBillSession | undefined)?.estimateNarration === 'string'
                    ? String((b.session as ErpBillSession).estimateNarration).trim()
                    : ''
                return (
                <tr key={b.id} className="border-b border-[var(--color-slate-700,#e8e4df)]/50">
                  <td className="px-3 py-2.5">
                    <input type="checkbox" checked={selected.has(b.id)} onChange={() => toggleOne(b.id)} aria-label={`Select ${b.bill_number}`} />
                  </td>
                  <td className="px-3 py-2.5">
                    {billed ? (
                      <button
                        type="button"
                        className="font-semibold text-emerald-800 hover:underline"
                        onClick={() => void openPreview(b.id)}
                      >
                        {b.bill_number}
                      </button>
                    ) : (
                      <Link href={billingEditPath(b.id)} className="font-semibold text-blue-700 hover:underline">
                        {b.bill_number}
                      </Link>
                    )}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{formatErpDateDdMmYyyy(b.created_at ?? b.bill_date)}</td>
                  <td className="max-w-[140px] truncate px-3 py-2.5">{b.customer_name || '—'}</td>
                  <td className="px-3 py-2.5 tabular-nums">{b.lines?.length ?? 0}</td>
                  <td className="px-3 py-2.5 font-semibold tabular-nums text-[var(--kc-accent,#c41e3a)]">
                    {formatMetalLedgerBillListTotal(b, {
                      metalLedgerShop: metalLedgerOn,
                      compactGrams: true,
                    })}
                  </td>
                  <td className="max-w-[120px] truncate px-3 py-2.5 text-[var(--color-jewelry-black,#1a1814)]">
                    {narration || '—'}
                  </td>
                  <td className="px-3 py-2.5">
                    {billed ? (
                      <span
                        className={`inline-flex min-h-[36px] items-center rounded-full border px-3 py-0.5 text-[10px] font-bold uppercase ${estimateStatusBadgeClass('billed')}`}
                      >
                        Billed
                      </span>
                    ) : (
                      <select
                        className={`min-h-[36px] rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${estimateStatusBadgeClass(effectiveStatus)}`}
                        value={effectiveStatus}
                        disabled={statusBusyId === b.id}
                        onChange={(e) => void changeStatus(b.id, e.target.value)}
                        aria-label={`Status for ${b.bill_number}`}
                      >
                        {STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {formatEstimateStatusLabel(s)}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {!billed ? (
                        <Link
                          href={billingEditPath(b.id)}
                          className="inline-flex size-9 items-center justify-center rounded-lg border border-[var(--color-slate-700,#e8e4df)] hover:bg-[var(--color-slate-900,#faf8f4)]"
                          title="Edit in billing"
                        >
                          <Pencil className="size-4" />
                        </Link>
                      ) : null}
                      {!billed && effectiveStatus !== 'cancelled' && canIssueApproval ? (
                        <button
                          type="button"
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 text-[11px] font-semibold text-amber-950 hover:bg-amber-100"
                          title="Issue as approval"
                          onClick={() => setIssueBill(b)}
                        >
                          <ClipboardList className="size-4" />
                          Issue
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="inline-flex size-9 items-center justify-center rounded-lg border border-[var(--color-slate-700,#e8e4df)] hover:bg-[var(--color-slate-900,#faf8f4)]"
                        title="Preview"
                        onClick={() => void openPreview(b.id)}
                      >
                        <Eye className="size-4" />
                      </button>
                      <button
                        type="button"
                        className="inline-flex size-9 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                        title="Download Excel report"
                        onClick={() => void downloadBillExcel(b.id)}
                      >
                        <FileSpreadsheet className="size-4" />
                      </button>
                      <ErpQuotePdfButton
                        bill={b}
                        brandLabel={brandLabel}
                        customerName={b.customer_name}
                        mobile={b.session?.mobile}
                        label=""
                        className="inline-flex size-9 items-center justify-center rounded-lg border border-[var(--color-slate-700,#e8e4df)] hover:bg-[var(--color-slate-900,#faf8f4)]"
                      />
                      {canDeleteRecords ? (
                      <button
                        type="button"
                        className="inline-flex size-9 items-center justify-center rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                        onClick={() => void deleteOne(b.id)}
                        title="Delete"
                      >
                        <Trash2 className="size-4" />
                      </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              )})
            )}
          </tbody>
        </table>
      </div>

      {selected.size > 0 ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={erpBtnGhost} onClick={() => void exportRows(bills.filter((b) => selected.has(b.id)))}>
            <FileSpreadsheet className="size-4" />
            Export detail ({selected.size})
          </button>
          {selected.size >= 2 ? (
            <button
              type="button"
              className={erpBtnPrimary}
              disabled={busy}
              onClick={() => void billSelectedTogether()}
            >
              <ShoppingCart className="size-4" />
              Bill selected together ({selected.size})
            </button>
          ) : null}
          <Link href={resellerErpModulePath('billing')} className={erpBtnGhost}>
            New quotation in billing
          </Link>
        </div>
      ) : (
        <Link href={resellerErpModulePath('billing')} className={`${erpBtnPrimary} inline-flex`}>
          Create quotation in billing
        </Link>
      )}

      <ErpBillPreviewModal bill={previewBill} kind="estimate" onClose={() => setPreviewBill(null)} />
      <ErpApprovalIssueModal
        open={!!issueBill}
        estimateLabel={issueBill ? String(issueBill.bill_number) : ''}
        busy={issueBusy}
        onClose={() => {
          if (!issueBusy) setIssueBill(null)
        }}
        onConfirm={(payload) => void issueApproval(payload)}
      />
    </div>
  )
}
