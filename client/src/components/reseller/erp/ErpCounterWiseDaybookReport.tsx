'use client'

import { useCallback, useEffect, useState } from 'react'
import axios from '@/lib/axios'
import { ArrowLeft, Download, FileText, Loader2 } from 'lucide-react'
import { ErpDateInput } from '@/components/reseller/erp/ErpDateInput'
import { erpBtnGhost, erpBtnPrimary, erpCardCls, erpErr, erpInputCls } from '@/components/reseller/erp/erp-ui'
import { previewCounterWiseDaybookPdf } from '@/lib/erp-counter-wise-daybook-pdf'
import { useAuth } from '@/hooks/useAuth'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'

type DaybookEvent = {
  sno: number
  party: string
  department: string
  description: string
  datetime: string
  employee?: string
  order_no?: string
  purity?: string | number
  qty?: string | number
  receipt_gm: number
  issue_gm: number
  remaining_gm: number
  pure_gm?: number
  counter?: string
}

type Report = {
  from: string
  to: string
  counter: string
  jewellery_metal?: string | null
  events: DaybookEvent[]
  totals: { receipt_gm: number; issue_gm: number; remaining_gm: number }
}

function exactGm(n: number): string {
  if (!Number.isFinite(n)) return '0.000'
  return (Math.round(n * 1000) / 1000).toFixed(3)
}

export function ErpCounterWiseDaybookReport({
  defaultFrom,
  defaultTo,
  onBack,
}: {
  defaultFrom: string
  defaultTo: string
  onBack: () => void
}) {
  const auth = useAuth()
  const [from, setFrom] = useState(defaultFrom)
  const [to, setTo] = useState(defaultTo)
  const [jewelleryMetal, setJewelleryMetal] = useState<'silver' | 'gold'>('silver')
  const [counter, setCounter] = useState<'all' | 'metal' | 'item' | 'approval' | 'stock'>('all')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [data, setData] = useState<Report | null>(null)

  const load = useCallback(async () => {
    setBusy(true)
    setErr(null)
    try {
      const res = await axios.get<Report>('/api/reseller/erp/ledger/reports/counter-wise-daybook', {
        params: { from, to, jewellery_metal: jewelleryMetal, counter },
      })
      setData(res.data)
    } catch (e) {
      setErr(erpErr(e))
      setData(null)
    } finally {
      setBusy(false)
    }
  }, [from, to, jewelleryMetal, counter])

  useEffect(() => {
    void load()
  }, [load])

  const exportExcel = () => {
    if (!data) return
    const header = [
      'Sno',
      'Party',
      'Department',
      'Description',
      'Datetime',
      'Employee',
      'Order No / Item',
      'Tree',
      'Purity',
      'Qty',
      'Receipt Weight',
      'Issue Weight',
      'Remaining Weight',
      'Pure',
    ]
    const lines = [header.join(',')]
    const esc = (v: unknown) => {
      const s = String(v ?? '')
      if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
      return s
    }
    for (const e of data.events) {
      lines.push(
        [
          e.sno,
          e.party,
          e.department,
          e.description,
          e.datetime,
          e.employee || '-',
          e.order_no || '',
          '-',
          e.purity ?? '',
          e.qty ?? '',
          exactGm(e.receipt_gm),
          exactGm(e.issue_gm),
          exactGm(e.remaining_gm),
          exactGm(e.pure_gm ?? e.remaining_gm),
        ]
          .map(esc)
          .join(','),
      )
    }
    lines.push(
      [
        'Total Weight',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        exactGm(data.totals.receipt_gm),
        exactGm(data.totals.issue_gm),
        exactGm(data.totals.remaining_gm),
        '',
      ].join(','),
    )
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `counter-wise-daybook-${jewelleryMetal}-${counter}-${data.from}-${data.to}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const previewPdf = async () => {
    if (!data) return
    const u = auth.user as Record<string, unknown> | null | undefined
    await previewCounterWiseDaybookPdf({
      from: data.from,
      to: data.to,
      shopName: String(u?.shop_name || u?.business_name || u?.name || '').trim() || undefined,
      jewelleryMetal,
      counter,
      events: data.events,
      totals: data.totals,
    })
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={erpBtnGhost} onClick={onBack}>
          <ArrowLeft className="size-4" />
          All reports
        </button>
        <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
          Counter wise daybook
        </p>
      </div>

      <div className={`${erpCardCls} space-y-3`}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            Metal
            <select
              className={`${erpInputCls} mt-1`}
              value={jewelleryMetal}
              onChange={(e) => setJewelleryMetal(e.target.value as 'silver' | 'gold')}
            >
              <option value="silver">Silver</option>
              <option value="gold">Gold</option>
            </select>
          </label>
          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            Counter
            <select
              className={`${erpInputCls} mt-1`}
              value={counter}
              onChange={(e) => setCounter(e.target.value as typeof counter)}
            >
              <option value="all">All counters</option>
              <option value="metal">Metal</option>
              <option value="item">Item</option>
              <option value="approval">Approval</option>
              <option value="stock">Stock</option>
            </select>
          </label>
          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            From
            <ErpDateInput className={`${erpInputCls} mt-1`} value={from} onChange={setFrom} />
          </label>
          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            To
            <ErpDateInput className={`${erpInputCls} mt-1`} value={to} onChange={setTo} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void load()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            Run report
          </button>
          <button type="button" className={erpBtnGhost} disabled={busy || !data?.events.length} onClick={exportExcel}>
            <Download className="size-4" />
            Excel (CSV)
          </button>
          <button
            type="button"
            className={erpBtnGhost}
            disabled={busy || !data?.events.length}
            onClick={() => void previewPdf()}
          >
            <FileText className="size-4" />
            Preview PDF
          </button>
        </div>
        {err ? <p className="text-sm text-rose-700">{err}</p> : null}
      </div>

      {data ? (
        <div className={`${erpCardCls} space-y-3 overflow-hidden p-0 sm:p-0`}>
          <div className="grid grid-cols-3 gap-2 border-b border-[var(--color-slate-700,#e8e4df)] p-3 sm:p-4">
            {[
              { label: 'Receipt', value: `${exactGm(data.totals.receipt_gm)} g` },
              { label: 'Issue', value: `${exactGm(data.totals.issue_gm)} g` },
              { label: 'Remaining', value: `${exactGm(data.totals.remaining_gm)} g` },
            ].map((c) => (
              <div key={c.label} className="rounded-xl bg-[var(--color-slate-900,#f7f4ef)] px-2 py-2 text-center">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
                  {c.label}
                </p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                  {c.value}
                </p>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-[920px] w-full border-collapse text-left text-xs">
              <thead className="bg-[var(--color-slate-900,#f7f4ef)] text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/55">
                <tr>
                  <th className="px-2 py-2.5 sm:px-3">Sno</th>
                  <th className="px-2 py-2.5 sm:px-3">Party</th>
                  <th className="px-2 py-2.5 sm:px-3">Department</th>
                  <th className="px-2 py-2.5 sm:px-3">Description</th>
                  <th className="px-2 py-2.5 sm:px-3">Date</th>
                  <th className="px-2 py-2.5 sm:px-3">Ref</th>
                  <th className="px-2 py-2.5 text-right sm:px-3">Receipt</th>
                  <th className="px-2 py-2.5 text-right sm:px-3">Issue</th>
                  <th className="px-2 py-2.5 text-right sm:px-3">Remaining</th>
                </tr>
              </thead>
              <tbody>
                {!data.events.length ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="px-4 py-10 text-center text-[var(--color-jewelry-black,#1a1814)]/45"
                    >
                      No counter movements in this period.
                    </td>
                  </tr>
                ) : (
                  data.events.map((e) => (
                    <tr
                      key={`${e.sno}-${e.department}-${e.order_no}`}
                      className="border-t border-[var(--color-slate-700,#e8e4df)]/70 text-[var(--color-jewelry-black,#1a1814)]"
                    >
                      <td className="px-2 py-2 tabular-nums sm:px-3">{e.sno}</td>
                      <td className="max-w-[140px] truncate px-2 py-2 sm:px-3">{e.party || '—'}</td>
                      <td className="px-2 py-2 font-medium sm:px-3">{e.department}</td>
                      <td className="max-w-[180px] truncate px-2 py-2 sm:px-3">{e.description}</td>
                      <td className="whitespace-nowrap px-2 py-2 sm:px-3">
                        {/^\d{4}-\d{2}-\d{2}/.test(String(e.datetime || ''))
                          ? formatErpDateDdMmYyyy(String(e.datetime).slice(0, 10))
                          : e.datetime || '—'}
                      </td>
                      <td className="px-2 py-2 font-semibold text-emerald-800 sm:px-3">
                        {e.order_no || '—'}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums sm:px-3">
                        {e.receipt_gm >= 0.0005 ? exactGm(e.receipt_gm) : '—'}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums sm:px-3">
                        {e.issue_gm >= 0.0005 ? exactGm(e.issue_gm) : '—'}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums sm:px-3">
                        {exactGm(e.remaining_gm)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  )
}
