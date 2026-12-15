'use client'

import { useCallback, useEffect, useState } from 'react'
import axios from '@/lib/axios'
import { erpBtnGhost, erpBtnPrimary, erpCardCls, erpInputCls } from '@/components/reseller/erp/erp-ui'
import { useAuth } from '@/hooks/useAuth'
import { previewStaffDaybookPdf } from '@/lib/erp-ledger-staff-daybook-pdf'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'

type DaybookRow = {
  source: string
  date: string
  entry_type: string
  staff: string
  ref: string
  narration: string
  category: string
  metal: string
  amount_inr: number
  metal_gm: number
  cash_balance_inr: number
  gold_balance_gm: number
  silver_balance_gm: number
}

type Report = {
  staff: string
  staff_options: string[]
  opening: { cash_inr: number; gold_gm: number; silver_gm: number }
  closing: { cash_inr: number; gold_gm: number; silver_gm: number }
  rows: DaybookRow[]
}

function csvEscape(v: unknown) {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function ErpStaffDaybookSection({
  defaultFrom,
  defaultTo,
  onBack,
}: {
  defaultFrom: string
  defaultTo: string
  onBack: () => void
}) {
  const [from, setFrom] = useState(defaultFrom)
  const [to, setTo] = useState(defaultTo)
  const [staff, setStaff] = useState('')
  const [report, setReport] = useState<Report | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const auth = useAuth()

  const load = useCallback(async () => {
    setBusy(true)
    setErr('')
    try {
      const res = await axios.get<Report>('/api/reseller/erp/ledger/reports/staff-daybook', {
        params: { from, to, staff },
      })
      setReport(res.data)
    } catch (e: unknown) {
      const msg = axios.isAxiosError(e) ? e.response?.data?.error : ''
      setErr(String(msg || 'Could not load staff daybook'))
    } finally {
      setBusy(false)
    }
  }, [from, to, staff])

  useEffect(() => {
    void load()
  }, [load])

  function downloadCsv() {
    if (!report) return
    const head = [
      'Date',
      'Staff',
      'Source',
      'Type',
      'Ref',
      'Category',
      'Metal',
      'Amount',
      'Grams',
      'Cash balance',
      'Gold balance',
      'Silver balance',
      'Narration',
    ]
    const lines = [
      `Opening cash,${report.opening.cash_inr},Opening gold g,${report.opening.gold_gm},Opening silver g,${report.opening.silver_gm}`,
      head.join(','),
      ...report.rows.map((r) =>
        [
          r.date,
          r.staff,
          r.source,
          r.entry_type,
          r.ref,
          r.category,
          r.metal,
          r.amount_inr,
          r.metal_gm,
          r.cash_balance_inr,
          r.gold_balance_gm,
          r.silver_balance_gm,
          r.narration,
        ]
          .map(csvEscape)
          .join(','),
      ),
      `Closing cash,${report.closing.cash_inr},Closing gold g,${report.closing.gold_gm},Closing silver g,${report.closing.silver_gm}`,
    ]
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `staff-daybook-${staff || 'all'}-${from}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className={`${erpCardCls} space-y-3 p-3`} id="staff-daybook-print">
      <div className="flex flex-wrap items-end gap-2">
        <button type="button" className={erpBtnGhost} onClick={onBack}>
          Back
        </button>
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]">
          From
          <input className={`${erpInputCls} mt-1`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]">
          To
          <input className={`${erpInputCls} mt-1`} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]">
          Staff
          <select className={`${erpInputCls} mt-1`} value={staff} onChange={(e) => setStaff(e.target.value)}>
            <option value="">All staff</option>
            {(report?.staff_options || []).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void load()}>
          {busy ? 'Loading…' : 'View'}
        </button>
        <button type="button" className={erpBtnGhost} disabled={!report} onClick={downloadCsv}>
          Download Excel
        </button>
        <button
          type="button"
          className={erpBtnGhost}
          disabled={!report}
          onClick={() => {
            if (!report) return
            const u = auth.user as Record<string, unknown> | null | undefined
            const shopName =
              String(u?.shop_name || u?.business_name || u?.name || '').trim() || undefined
            const periodLabel = `${formatErpDateDdMmYyyy(from)} to ${formatErpDateDdMmYyyy(to)}`
            void previewStaffDaybookPdf({
              shopName,
              staff: staff || 'All staff',
              periodLabel,
              opening: report.opening,
              closing: report.closing,
              rows: report.rows.map((r) => ({
                date: r.date,
                staff: r.staff,
                source: r.source,
                entry_type: r.entry_type,
                ref: r.ref,
                metal: r.metal,
                amount_inr: r.amount_inr,
                metal_gm: r.metal_gm,
                cash_balance_inr: r.cash_balance_inr,
                gold_balance_gm: r.gold_balance_gm,
                silver_balance_gm: r.silver_balance_gm,
                narration: r.narration,
              })),
            })
          }}
        >
          Preview PDF
        </button>
      </div>
      {err ? <p className="text-sm text-rose-700">{err}</p> : null}
      {report ? (
        <>
          <div className="grid gap-2 text-sm text-[var(--color-jewelry-black,#1a1814)] sm:grid-cols-3">
            <p>Opening cash ₹{report.opening.cash_inr.toFixed(2)}</p>
            <p>Opening gold {report.opening.gold_gm.toFixed(3)} g</p>
            <p>Opening silver {report.opening.silver_gm.toFixed(3)} g</p>
            <p>Closing cash ₹{report.closing.cash_inr.toFixed(2)}</p>
            <p>Closing gold {report.closing.gold_gm.toFixed(3)} g</p>
            <p>Closing silver {report.closing.silver_gm.toFixed(3)} g</p>
          </div>
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full min-w-[720px] text-left text-xs text-[var(--color-jewelry-black,#1a1814)]">
              <thead className="sticky top-0 bg-[var(--color-slate-900,#f7f4ef)]">
                <tr>
                  {['Date', 'Staff', 'Type', 'Ref', 'Metal', '₹', 'g', 'Cash bal', 'Gold bal', 'Silver bal', 'Details'].map(
                    (h) => (
                      <th key={h} className="px-2 py-1 font-semibold">
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r, i) => (
                  <tr key={`${r.source}-${i}`} className="border-t border-[var(--color-slate-700,#e8e4df)]">
                    <td className="px-2 py-1">{String(r.date).slice(0, 10)}</td>
                    <td className="px-2 py-1">{r.staff || '—'}</td>
                    <td className="px-2 py-1">
                      {r.source} · {r.entry_type}
                    </td>
                    <td className="px-2 py-1">{r.ref || '—'}</td>
                    <td className="px-2 py-1">{r.metal || r.category || '—'}</td>
                    <td className="px-2 py-1 tabular-nums">{r.amount_inr.toFixed(2)}</td>
                    <td className="px-2 py-1 tabular-nums">{r.metal_gm.toFixed(3)}</td>
                    <td className="px-2 py-1 tabular-nums">{r.cash_balance_inr.toFixed(2)}</td>
                    <td className="px-2 py-1 tabular-nums">{r.gold_balance_gm.toFixed(3)}</td>
                    <td className="px-2 py-1 tabular-nums">{r.silver_balance_gm.toFixed(3)}</td>
                    <td className="px-2 py-1">{r.narration}</td>
                  </tr>
                ))}
                {report.rows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-2 py-4 text-[var(--color-jewelry-black,#1a1814)]/60">
                      No entries for this staff in these dates.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  )
}
