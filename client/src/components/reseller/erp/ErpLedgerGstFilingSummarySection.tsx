'use client'

import { useCallback, useEffect, useState } from 'react'
import axios from '@/lib/axios'
import { useAuth } from '@/hooks/useAuth'
import { ArrowLeft, Download, FileText, Loader2, Scale } from 'lucide-react'
import { ErpDateInput } from '@/components/reseller/erp/ErpDateInput'
import { erpBtnGhost, erpBtnPrimary, erpCardCls, erpErr, erpInputCls } from '@/components/reseller/erp/erp-ui'
import { formatErpInr } from '@/lib/reseller-erp-modules'
import { formatErpDateDdMmYyyy, erpDateFilterToIso } from '@/lib/erp-date-format'
import { buildGstSalesPeriodLabel } from '@/lib/erp-ledger-gst-sales-register-pdf'
import { previewGstFilingSummaryPdf } from '@/lib/erp-ledger-gst-filing-summary-pdf'
import type { GstSalesRegisterGstTotals } from '@/lib/erp-ledger-gst-sales-register-pdf'

type PurchaseRow = {
  source: string
  doc_number: string
  doc_date: string
  party_name: string
  reference?: string
  total_inr: number
  taxable_inr?: number
  cgst_inr?: number
  sgst_inr?: number
  igst_inr?: number
  gst_total_inr?: number
}

type FilingReport = {
  sales: {
    bills: {
      bill_number: string
      bill_date: string
      customer_name: string
      item_count: number
      total_inr: number
      taxable_inr?: number
      cgst_inr?: number
      sgst_inr?: number
      igst_inr?: number
      gst_total_inr?: number
    }[]
    gst_totals?: GstSalesRegisterGstTotals
    summary: { total: number; totalValue: number }
    metal: {
      goldWeightGm: number
      silverWeightGm: number
      goldValueInr: number
      silverValueInr: number
    }
  }
  purchases: {
    purchases: PurchaseRow[]
    gst_totals?: GstSalesRegisterGstTotals
    summary: { total: number; totalValue: number }
  }
  net_gst: {
    output_gst_total_inr: number
    input_gst_total_inr: number
    net_cgst_inr: number
    net_sgst_inr: number
    net_igst_inr: number
    net_gst_payable_inr: number
  }
}

type Props = {
  defaultFrom: string
  defaultTo: string
  onBack: () => void
}

const tableBorder = 'border border-[var(--color-slate-700,#e8e4df)]'
const cellBorder = `${tableBorder} px-2 py-2 sm:px-3 sm:py-2.5`

function GstDocTable({
  rows,
  kind,
  totals,
}: {
  kind: 'sale' | 'purchase'
  rows: Array<Record<string, unknown>>
  totals?: GstSalesRegisterGstTotals
}) {
  const sale = kind === 'sale'
  const colSpan = sale ? 10 : 11
  return (
    <div className="overflow-x-auto rounded-xl bg-white">
      <table className={`min-w-full min-w-[920px] border-collapse text-left text-xs ${tableBorder}`}>
        <thead className="bg-[var(--color-slate-900,#f7f4ef)] text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/55">
          <tr>
            {!sale ? <th className={cellBorder}>Type</th> : null}
            <th className={cellBorder}>{sale ? 'Bill no' : 'Doc no'}</th>
            <th className={cellBorder}>Date</th>
            <th className={cellBorder}>{sale ? 'Customer' : 'Party'}</th>
            {!sale ? <th className={cellBorder}>Reference</th> : null}
            {sale ? <th className={`${cellBorder} text-right`}>Items</th> : null}
            <th className={`${cellBorder} text-right`}>Taxable</th>
            <th className={`${cellBorder} text-right`}>CGST</th>
            <th className={`${cellBorder} text-right`}>SGST</th>
            <th className={`${cellBorder} text-right`}>IGST</th>
            <th className={`${cellBorder} text-right`}>GST</th>
            <th className={`${cellBorder} text-right`}>Net total</th>
          </tr>
        </thead>
        <tbody>
          {!rows.length ? (
            <tr>
              <td colSpan={colSpan} className={`${cellBorder} py-8 text-center text-[var(--color-jewelry-black,#1a1814)]/45`}>
                No rows in this period.
              </td>
            </tr>
          ) : (
            rows.map((r, i) => (
              <tr key={`${kind}-${i}`}>
                {!sale ? (
                  <td className={cellBorder}>{r.source === 'pv' ? 'PV' : 'Purchase'}</td>
                ) : null}
                <td className={`${cellBorder} font-semibold text-emerald-800`}>
                  {String(sale ? r.bill_number : r.doc_number)}
                </td>
                <td className={cellBorder}>{formatErpDateDdMmYyyy(String(r.bill_date ?? r.doc_date ?? ''))}</td>
                <td className={`${cellBorder} break-words`}>
                  {String(sale ? r.customer_name : r.party_name) || '—'}
                </td>
                {!sale ? <td className={`${cellBorder} break-words text-[11px]`}>{String(r.reference || '—')}</td> : null}
                {sale ? (
                  <td className={`${cellBorder} text-right tabular-nums`}>{String(r.item_count ?? '')}</td>
                ) : null}
                <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(Number(r.taxable_inr) || 0)}</td>
                <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(Number(r.cgst_inr) || 0)}</td>
                <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(Number(r.sgst_inr) || 0)}</td>
                <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(Number(r.igst_inr) || 0)}</td>
                <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(Number(r.gst_total_inr) || 0)}</td>
                <td className={`${cellBorder} text-right font-semibold tabular-nums`}>
                  {formatErpInr(Number(r.total_inr) || 0)}
                </td>
              </tr>
            ))
          )}
          {rows.length > 0 && totals ? (
            <tr className="bg-[var(--color-slate-900,#f7f4ef)] font-bold text-[var(--color-jewelry-black,#1a1814)]">
              <td className={cellBorder} colSpan={sale ? 4 : 5}>
                Totals
              </td>
              {sale ? <td className={cellBorder} /> : null}
              <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(totals.taxable_inr)}</td>
              <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(totals.cgst_inr)}</td>
              <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(totals.sgst_inr)}</td>
              <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(totals.igst_inr)}</td>
              <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(totals.gst_total_inr)}</td>
              <td className={`${cellBorder} text-right tabular-nums`}>{formatErpInr(totals.net_total_inr)}</td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  )
}

export function ErpLedgerGstFilingSummarySection({ defaultFrom, defaultTo, onBack }: Props) {
  const auth = useAuth()
  const [from, setFrom] = useState(defaultFrom)
  const [to, setTo] = useState(defaultTo)
  const [onDate, setOnDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [data, setData] = useState<FilingReport | null>(null)

  useEffect(() => {
    setFrom(defaultFrom)
    setTo(defaultTo)
  }, [defaultFrom, defaultTo])

  const shopName = (() => {
    const u = auth.user as Record<string, unknown> | null | undefined
    return String(u?.business_name || u?.shop_name || u?.name || '').trim() || undefined
  })()

  const load = useCallback(async () => {
    setBusy(true)
    setErr(null)
    try {
      const params: Record<string, string> = { ledger_scope: 'official' }
      const onIso = erpDateFilterToIso(onDate)
      if (onIso) params.on = onIso
      else {
        const fromIso = erpDateFilterToIso(from)
        const toIso = erpDateFilterToIso(to)
        if (fromIso) params.from = fromIso
        if (toIso) params.to = toIso
      }
      const res = await axios.get<FilingReport>('/api/reseller/erp/ledger/reports/gst-filing-summary', { params })
      setData(res.data)
    } catch (e) {
      setErr(erpErr(e))
      setData(null)
    } finally {
      setBusy(false)
    }
  }, [from, to, onDate])

  useEffect(() => {
    void load()
  }, [load])

  const exportCsv = async () => {
    const params = new URLSearchParams({ ledger_scope: 'official' })
    const onIso = erpDateFilterToIso(onDate)
    if (onIso) params.set('on', onIso)
    else {
      const fromIso = erpDateFilterToIso(from)
      const toIso = erpDateFilterToIso(to)
      if (fromIso) params.set('from', fromIso)
      if (toIso) params.set('to', toIso)
    }
    const res = await axios.get(`/api/reseller/erp/ledger/reports/gst-filing-summary/export?${params}`, {
      responseType: 'blob',
    })
    const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `gst-filing-summary-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const previewPdf = async () => {
    if (!data) return
    const periodLabel = buildGstSalesPeriodLabel(
      erpDateFilterToIso(from) || '',
      erpDateFilterToIso(to) || '',
      erpDateFilterToIso(onDate) || '',
    )
    setBusy(true)
    try {
      await previewGstFilingSummaryPdf({ shopName, periodLabel, report: data })
    } catch (e) {
      setErr(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const net = data?.net_gst

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={erpBtnGhost} onClick={onBack}>
          <ArrowLeft className="size-4" />
          All reports
        </button>
        <p className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
          <Scale className="size-4 text-[var(--kc-accent,#c41e3a)]" />
          GST filing summary (sales + purchases)
        </p>
      </div>

      <div className={`${erpCardCls} space-y-3`}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            From
            <ErpDateInput className={`${erpInputCls} mt-1`} value={onDate ? '' : from} onChange={setFrom} />
          </label>
          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            To
            <ErpDateInput className={`${erpInputCls} mt-1`} value={onDate ? '' : to} onChange={setTo} />
          </label>
          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            On date
            <ErpDateInput className={`${erpInputCls} mt-1`} value={onDate} onChange={setOnDate} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void load()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            Run report
          </button>
          <button type="button" className={erpBtnGhost} disabled={busy || !data} onClick={() => void exportCsv()}>
            <Download className="size-4" />
            Excel (CSV)
          </button>
          <button type="button" className={erpBtnGhost} disabled={busy || !data} onClick={() => void previewPdf()}>
            <FileText className="size-4" />
            Preview PDF
          </button>
        </div>
        {err ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
            {err}
          </p>
        ) : null}
      </div>

      {net ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: 'Output GST (sales)', value: formatErpInr(net.output_gst_total_inr) },
            { label: 'Input GST (purchases)', value: formatErpInr(net.input_gst_total_inr) },
            { label: 'Net CGST', value: formatErpInr(net.net_cgst_inr) },
            { label: 'Net SGST', value: formatErpInr(net.net_sgst_inr) },
            { label: 'Net IGST', value: formatErpInr(net.net_igst_inr) },
            {
              label: 'Net GST payable',
              value: formatErpInr(net.net_gst_payable_inr),
              cls: 'border-emerald-200 bg-emerald-50',
            },
          ].map((k) => (
            <div
              key={k.label}
              className={`rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 py-2 ${k.cls ?? ''}`}
            >
              <p className="text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">{k.label}</p>
              <p className="text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">{k.value}</p>
            </div>
          ))}
        </div>
      ) : null}

      {data ? (
        <>
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
              Output tax — GST sales ({data.sales.summary.total} bills · {formatErpInr(data.sales.summary.totalValue)})
            </p>
            <GstDocTable kind="sale" rows={data.sales.bills as unknown as Record<string, unknown>[]} totals={data.sales.gst_totals} />
          </div>
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
              Input tax — PV &amp; purchases ({data.purchases.summary.total} docs ·{' '}
              {formatErpInr(data.purchases.summary.totalValue)})
            </p>
            <GstDocTable
              kind="purchase"
              rows={data.purchases.purchases as unknown as Record<string, unknown>[]}
              totals={data.purchases.gst_totals}
            />
          </div>
        </>
      ) : null}
    </div>
  )
}